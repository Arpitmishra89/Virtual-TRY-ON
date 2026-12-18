import { describe, expect, it } from 'vitest';
import { createMappedLandmarkBuffer } from '../landmarkMapper';
import {
  OneEuroFilter1D,
  OneEuroFilter3D,
  PoseLandmarkSmoother,
} from '../oneEuroFilter';

describe('OneEuroFilter1D', () => {
  it('suppresses high-frequency jitter on stationary input', () => {
    const filter = new OneEuroFilter1D({ minCutoff: 0.8, beta: 0.05, dCutoff: 1.0 });
    const noisyInputs = [1.0, 1.05, 0.95, 1.04, 0.96, 1.05, 0.95];
    const outputs: number[] = [];

    noisyInputs.forEach((val, idx) => {
      outputs.push(filter.filter(val, (idx + 1) * 33));
    });

    // Variance of filtered tail should be substantially smaller than raw +-0.05 oscillation
    const tail = outputs.slice(2);
    const maxDeviation = Math.max(...tail.map((v) => Math.abs(v - 1.0)));
    expect(maxDeviation).toBeLessThan(0.03);
  });

  it('tracks rapid step changes quickly when beta is active', () => {
    const filter = new OneEuroFilter1D({ minCutoff: 1.0, beta: 0.25, dCutoff: 1.0 });
    filter.filter(0, 0);
    filter.filter(0, 16);
    const step1 = filter.filter(2.0, 32);
    const step2 = filter.filter(2.0, 48);

    expect(step1).toBeGreaterThan(0.4);
    expect(step2).toBeGreaterThan(step1);
  });

  it('handles invalid, duplicate, and non-monotonic timestamps safely', () => {
    const filter = new OneEuroFilter1D();
    expect(filter.filter(0.5, 100)).toBe(0.5);

    // Duplicate timestamp -> returns previous value unchanged
    expect(filter.filter(10, 100)).toBe(0.5);
    // Backward timestamp -> returns previous value unchanged
    expect(filter.filter(10, 80)).toBe(0.5);
    // NaN timestamp -> returns previous value unchanged
    expect(filter.filter(10, Number.NaN)).toBe(0.5);
    // NaN value -> returns previous value unchanged
    expect(filter.filter(Number.NaN, 130)).toBe(0.5);
  });

  it('clamps large delta times and resets cleanly', () => {
    const filter = new OneEuroFilter1D();
    filter.filter(1.0, 100);
    // 10 second gap clamped cleanly without NaN or overshoot
    const afterGap = filter.filter(2.0, 10_100);
    expect(Number.isFinite(afterGap)).toBe(true);
    expect(afterGap).toBeGreaterThanOrEqual(1.0);
    expect(afterGap).toBeLessThanOrEqual(2.0);

    filter.reset();
    expect(filter.hasState()).toBe(false);
    expect(filter.filter(5.0, 50)).toBe(5.0);
  });
});

describe('OneEuroFilter3D & PoseLandmarkSmoother', () => {
  it('filters 3D coordinates independently and writes into preallocated buffer', () => {
    const f3d = new OneEuroFilter3D();
    const out = { x: 0, y: 0, z: 0 };
    f3d.filter(1, 2, 3, 10, out);
    expect(out).toEqual({ x: 1, y: 2, z: 3 });

    const f3dNext = f3d.filter(1.2, 2.2, 3.2, 43, out);
    expect(f3dNext.x).toBeGreaterThan(1);
    expect(f3dNext.x).toBeLessThan(1.2);

    const smoother = new PoseLandmarkSmoother();
    const raw = createMappedLandmarkBuffer(33);
    const smoothed = createMappedLandmarkBuffer(33);
    raw[11] = {
      index: 11,
      x: 0.4,
      y: 0.2,
      z: 0,
      ndcX: 0,
      ndcY: 0,
      mirroredX: 0,
      visibility: 0.95,
      isValid: true,
    };

    smoother.smooth(raw, 100, smoothed);
    expect(smoothed[11].x).toBeCloseTo(0.4, 6);

    // Single-frame visibility drop does not wipe filter state
    raw[11].isValid = false;
    smoother.smooth(raw, 133, smoothed);

    // 5 consecutive invalid frames reset the filter cleanly
    for (let k = 0; k < 4; k += 1) {
      smoother.smooth(raw, 166 + k * 33, smoothed);
    }

    raw[11].isValid = true;
    raw[11].x = -0.8;
    smoother.smooth(raw, 330, smoothed);
    expect(smoothed[11].x).toBeCloseTo(-0.8, 6);
  });
});

