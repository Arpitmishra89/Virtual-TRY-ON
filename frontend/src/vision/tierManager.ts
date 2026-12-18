import type {
  PoseDelegate,
  QualityProfile,
  QualityTier,
  QualityTierMode,
} from '../types/ar';

export const TIER_PROFILES: Record<QualityTier, QualityProfile> = {
  high: {
    tier: 'high',
    maxDpr: 1.5,
    recommendedPoseModel: 'full',
    segmenterStride: 2,
    webcamIdealWidth: 1280,
    webcamIdealHeight: 720,
  },
  balanced: {
    tier: 'balanced',
    maxDpr: 1.25,
    recommendedPoseModel: 'lite',
    segmenterStride: 3,
    webcamIdealWidth: 1280,
    webcamIdealHeight: 720,
  },
  low: {
    tier: 'low',
    maxDpr: 1.0,
    recommendedPoseModel: 'lite',
    segmenterStride: 0,
    webcamIdealWidth: 640,
    webcamIdealHeight: 480,
  },
};

export const WARMUP_SAMPLE_COUNT = 10;

export interface DeviceHints {
  hardwareConcurrency?: number;
  deviceMemory?: number;
  viewportWidth?: number;
}

export function detectInitialTier(hints?: DeviceHints): QualityTier {
  const cores =
    hints?.hardwareConcurrency ??
    (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined);
  const mem =
    hints?.deviceMemory ??
    (typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined);
  const width =
    hints?.viewportWidth ??
    (typeof window !== 'undefined' ? window.innerWidth : undefined);

  if ((typeof mem === 'number' && mem <= 2) || (typeof cores === 'number' && cores <= 2)) {
    return 'low';
  }
  if (
    (typeof mem === 'number' && mem <= 4) ||
    (typeof cores === 'number' && cores <= 4) ||
    (typeof width === 'number' && width > 0 && width <= 640)
  ) {
    return 'balanced';
  }
  return 'high';
}

export function classifyMeasuredTier(
  avgPoseInferenceMs: number,
  renderFps: number,
  delegate: PoseDelegate | null,
): QualityTier {
  if (avgPoseInferenceMs > 55 || (renderFps > 0 && renderFps < 18)) {
    return 'low';
  }
  if (avgPoseInferenceMs > 28 || delegate === 'CPU' || (renderFps > 0 && renderFps < 26)) {
    return 'balanced';
  }
  return 'high';
}

/**
 * Profiles the first ~10 inference cycles on startup to select an adaptive quality tier,
 * while supporting deterministic manual overrides (`auto | high | balanced | low`).
 */
export class QualityTierManager {
  private mode: QualityTierMode = 'auto';
  private activeTier: QualityTier;
  private readonly samples: number[] = [];
  private avgPoseInferenceMs = 0;
  private finalizedAuto = false;

  constructor(initialHints?: DeviceHints) {
    this.activeTier = detectInitialTier(initialHints);
  }

  public getMode(): QualityTierMode {
    return this.mode;
  }

  public getActiveTier(): QualityTier {
    return this.activeTier;
  }

  public getActiveProfile(): QualityProfile {
    return TIER_PROFILES[this.activeTier];
  }

  public getAvgPoseInferenceMs(): number {
    return Number(this.avgPoseInferenceMs.toFixed(1));
  }

  public setMode(mode: QualityTierMode): QualityProfile {
    this.mode = mode;
    if (mode !== 'auto') {
      this.activeTier = mode;
    } else if (this.finalizedAuto) {
      this.activeTier = classifyMeasuredTier(this.avgPoseInferenceMs, 30, null);
    }
    return this.getActiveProfile();
  }

  public recordPoseSample(
    inferenceMs: number,
    renderFps: number,
    delegate: PoseDelegate | null,
  ): { changed: boolean; profile: QualityProfile } {
    const safeMs = Number.isFinite(inferenceMs) && inferenceMs >= 0 ? inferenceMs : 0;
    this.samples.push(safeMs);
    if (this.samples.length > WARMUP_SAMPLE_COUNT) {
      this.samples.shift();
    }

    const total = this.samples.reduce((sum, val) => sum + val, 0);
    this.avgPoseInferenceMs = this.samples.length > 0 ? total / this.samples.length : 0;

    if (this.mode !== 'auto') {
      return { changed: false, profile: this.getActiveProfile() };
    }

    // Lock auto tier cleanly after warmup window, but permit step-down if sustained slowdowns occur
    if (!this.finalizedAuto && this.samples.length >= WARMUP_SAMPLE_COUNT) {
      this.finalizedAuto = true;
      const measured = classifyMeasuredTier(this.avgPoseInferenceMs, renderFps, delegate);
      const changed = measured !== this.activeTier;
      this.activeTier = measured;
      return { changed, profile: this.getActiveProfile() };
    }

    if (this.finalizedAuto && this.activeTier !== 'low') {
      const measured = classifyMeasuredTier(this.avgPoseInferenceMs, renderFps, delegate);
      const rank: Record<QualityTier, number> = { high: 2, balanced: 1, low: 0 };
      if (rank[measured] < rank[this.activeTier]) {
        this.activeTier = measured;
        return { changed: true, profile: this.getActiveProfile() };
      }
    }

    return { changed: false, profile: this.getActiveProfile() };
  }

  public reset(): void {
    this.samples.length = 0;
    this.avgPoseInferenceMs = 0;
    this.finalizedAuto = false;
    if (this.mode === 'auto') {
      this.activeTier = detectInitialTier();
    }
  }
}

