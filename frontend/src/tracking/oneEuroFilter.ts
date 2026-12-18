import type { MappedLandmark, OneEuroFilterParams } from '../types/ar';
import { TRACKED_KEYPOINT_LIST } from '../vision/config';

export const DEFAULT_ONE_EURO_PARAMS: OneEuroFilterParams = {
  minCutoff: 1.2,
  beta: 0.08,
  dCutoff: 1.0,
};

const MIN_DT_SEC = 1 / 240;
const MAX_DT_SEC = 0.25;

function computeSmoothingAlpha(cutoffHz: number, dtSec: number): number {
  const safeCutoff = Math.max(0.001, cutoffHz);
  const tau = 1 / (2 * Math.PI * safeCutoff);
  return 1 / (1 + tau / dtSec);
}

/**
 * 1D One Euro Filter for low-latency jitter suppression.
 * Adapts cutoff frequency dynamically based on signal velocity:
 * low cutoff when still (reduces jitter), high cutoff when moving fast (reduces lag).
 */
export class OneEuroFilter1D {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;

  private initialized = false;
  private xPrev = 0;
  private dxPrev = 0;
  private lastTimestampMs = -Infinity;

  constructor(params: Partial<OneEuroFilterParams> = {}) {
    const merged = { ...DEFAULT_ONE_EURO_PARAMS, ...params };
    this.minCutoff = merged.minCutoff;
    this.beta = merged.beta;
    this.dCutoff = merged.dCutoff;
  }

  public hasState(): boolean {
    return this.initialized;
  }

  public reset(): void {
    this.initialized = false;
    this.xPrev = 0;
    this.dxPrev = 0;
    this.lastTimestampMs = -Infinity;
  }

  public updateParams(params: Partial<OneEuroFilterParams>): void {
    if (typeof params.minCutoff === 'number' && Number.isFinite(params.minCutoff)) {
      this.minCutoff = Math.max(0.05, params.minCutoff);
    }
    if (typeof params.beta === 'number' && Number.isFinite(params.beta)) {
      this.beta = Math.max(0, params.beta);
    }
    if (typeof params.dCutoff === 'number' && Number.isFinite(params.dCutoff)) {
      this.dCutoff = Math.max(0.05, params.dCutoff);
    }
  }

  public getParams(): OneEuroFilterParams {
    return {
      minCutoff: this.minCutoff,
      beta: this.beta,
      dCutoff: this.dCutoff,
    };
  }

  public filter(value: number, timestampMs: number): number {
    if (!Number.isFinite(value)) {
      return this.initialized ? this.xPrev : 0;
    }
    if (!Number.isFinite(timestampMs)) {
      return this.initialized ? this.xPrev : value;
    }

    if (!this.initialized) {
      this.initialized = true;
      this.xPrev = value;
      this.dxPrev = 0;
      this.lastTimestampMs = timestampMs;
      return value;
    }

    // Reject duplicate or backward timestamps to preserve derivative stability
    if (timestampMs <= this.lastTimestampMs) {
      return this.xPrev;
    }

    const rawDtSec = (timestampMs - this.lastTimestampMs) / 1000;
    const dtSec = Math.min(Math.max(rawDtSec, MIN_DT_SEC), MAX_DT_SEC);
    this.lastTimestampMs = timestampMs;

    const dx = (value - this.xPrev) / dtSec;
    const alphaD = computeSmoothingAlpha(this.dCutoff, dtSec);
    const edx = alphaD * dx + (1 - alphaD) * this.dxPrev;

    const adaptiveCutoff = this.minCutoff + this.beta * Math.abs(edx);
    const alphaX = computeSmoothingAlpha(adaptiveCutoff, dtSec);
    const filteredX = alphaX * value + (1 - alphaX) * this.xPrev;

    this.xPrev = filteredX;
    this.dxPrev = edx;
    return filteredX;
  }
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

/**
 * 3D One Euro Filter composed of independent X, Y, Z filters.
 */
export class OneEuroFilter3D {
  private readonly fx: OneEuroFilter1D;
  private readonly fy: OneEuroFilter1D;
  private readonly fz: OneEuroFilter1D;

  constructor(params: Partial<OneEuroFilterParams> = {}) {
    this.fx = new OneEuroFilter1D(params);
    this.fy = new OneEuroFilter1D(params);
    this.fz = new OneEuroFilter1D(params);
  }

  public reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }

  public updateParams(params: Partial<OneEuroFilterParams>): void {
    this.fx.updateParams(params);
    this.fy.updateParams(params);
    this.fz.updateParams(params);
  }

  public filter(
    x: number,
    y: number,
    z: number,
    timestampMs: number,
    out?: Point3D,
  ): Point3D {
    const target = out ?? { x: 0, y: 0, z: 0 };
    target.x = this.fx.filter(x, timestampMs);
    target.y = this.fy.filter(y, timestampMs);
    target.z = this.fz.filter(z, timestampMs);
    return target;
  }
}

/**
 * Maintains independent 3D One Euro Filters for tracked pose landmarks
 * and writes smoothed coordinates into a preallocated MappedLandmark[] buffer.
 */
export class PoseLandmarkSmoother {
  private static readonly INVALID_RESET_STREAK = 5;
  private readonly filters = new Map<number, OneEuroFilter3D>();
  private readonly invalidStreaks = new Map<number, number>();
  private readonly pointScratch: Point3D = { x: 0, y: 0, z: 0 };

  constructor(params: Partial<OneEuroFilterParams> = {}) {
    for (const item of TRACKED_KEYPOINT_LIST) {
      this.filters.set(item.index, new OneEuroFilter3D(params));
      this.invalidStreaks.set(item.index, 0);
    }
  }

  public updateParams(params: Partial<OneEuroFilterParams>): void {
    for (const filter of this.filters.values()) {
      filter.updateParams(params);
    }
  }

  public reset(): void {
    for (const filter of this.filters.values()) {
      filter.reset();
    }
    for (const key of this.invalidStreaks.keys()) {
      this.invalidStreaks.set(key, 0);
    }
  }

  public smooth(
    rawMapped: ReadonlyArray<MappedLandmark>,
    timestampMs: number,
    outSmoothed: MappedLandmark[],
  ): void {
    const count = Math.min(rawMapped.length, outSmoothed.length);
    for (let i = 0; i < count; i += 1) {
      const src = rawMapped[i];
      const dst = outSmoothed[i];
      dst.index = src.index;
      dst.ndcX = src.ndcX;
      dst.ndcY = src.ndcY;
      dst.mirroredX = src.mirroredX;
      dst.visibility = src.visibility;
      dst.isValid = src.isValid;

      const filter = this.filters.get(i);
      if (!filter) {
        dst.x = src.x;
        dst.y = src.y;
        dst.z = src.z;
        continue;
      }

      if (!src.isValid) {
        const nextStreak = (this.invalidStreaks.get(i) ?? 0) + 1;
        this.invalidStreaks.set(i, nextStreak);
        if (nextStreak >= PoseLandmarkSmoother.INVALID_RESET_STREAK) {
          filter.reset();
        }
        dst.x = src.x;
        dst.y = src.y;
        dst.z = src.z;
        continue;
      }

      this.invalidStreaks.set(i, 0);
      const smoothed = filter.filter(src.x, src.y, src.z, timestampMs, this.pointScratch);
      dst.x = smoothed.x;
      dst.y = smoothed.y;
      dst.z = smoothed.z;
    }
  }
}

