import { createDefaultBodyMeasurements } from './bodyMeasurements';
import type { BodyMeasurements, BodyProfile } from './types';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export interface BodyProfileEstimatorOptions {
  minReliableConfidence?: number;
  scaleGrowAlpha?: number;
  scaleShrinkAlpha?: number;
  ratioSmoothingAlpha?: number;
  positionShiftThreshold?: number;
  positionShiftRequiredFrames?: number;
}

const DEFAULT_OPTIONS: Required<BodyProfileEstimatorOptions> = {
  minReliableConfidence: 0.48,
  scaleGrowAlpha: 0.22,
  scaleShrinkAlpha: 0.08,
  ratioSmoothingAlpha: 0.12,
  positionShiftThreshold: 0.14,
  positionShiftRequiredFrames: 4,
};

/**
 * Maintains a temporally smoothed, outlier-resistant upper-body profile.
 * Prevents garment jitter/resets on noisy pose frames while adapting smoothly
 * when the user genuinely moves closer to or farther from the webcam.
 */
export class BodyProfileEstimator {
  private readonly options: Required<BodyProfileEstimatorOptions>;
  private profile: BodyProfile;
  private initialized = false;
  private disposed = false;

  constructor(options: BodyProfileEstimatorOptions = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.profile = this.createEmptyProfile();
  }

  public initialize(): void {
    this.disposed = false;
    this.reset();
  }

  public update(
    measurements: BodyMeasurements,
    deltaTimeSec: number,
    armsRaised = false,
  ): BodyProfile {
    if (this.disposed) {
      return this.getProfile();
    }

    const { confidence } = measurements;
    if (
      !confidence.isReliable ||
      confidence.overall < this.options.minReliableConfidence ||
      measurements.shoulderWidth <= 0 ||
      measurements.torsoLength <= 0
    ) {
      // Preserve last valid stable profile when landmarks are noisy or occluded
      return this.profile;
    }

    const dtFactor = clamp(deltaTimeSec * 30, 0.25, 2.5);
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (!this.profile.initialized) {
      this.profile = {
        initialized: true,
        measurements: {
          ...measurements,
          confidence: { ...confidence },
        },
        baselineShoulderWidth: measurements.shoulderWidth,
        baselineTorsoLength: measurements.torsoLength,
        confidence: confidence.overall,
        stableFrames: 1,
        positionShiftFrames: 0,
        lastUpdatedMs: nowMs,
      };
      this.initialized = true;
      return this.profile;
    }

    const prev = this.profile.measurements;
    const relativeShoulderDiff =
      Math.abs(measurements.shoulderWidth - this.profile.baselineShoulderWidth) /
      Math.max(0.05, this.profile.baselineShoulderWidth);

    const isPositionShiftCandidate =
      relativeShoulderDiff > this.options.positionShiftThreshold && !armsRaised;

    if (isPositionShiftCandidate) {
      this.profile.positionShiftFrames += 1;
    } else {
      this.profile.positionShiftFrames = Math.max(0, this.profile.positionShiftFrames - 1);
    }

    const sustainedShift =
      this.profile.positionShiftFrames >= this.options.positionShiftRequiredFrames;

    // Asymmetric smoothing protects against arm-raise shoulder pinch shrinking chest width
    const isShrinking = measurements.shoulderWidth < prev.shoulderWidth;
    let scaleAlpha: number;
    if (sustainedShift) {
      scaleAlpha = clamp(0.32 * dtFactor, 0.1, 0.65);
    } else if (isShrinking && armsRaised) {
      scaleAlpha = clamp(this.options.scaleShrinkAlpha * 0.25 * dtFactor, 0.01, 0.12);
    } else if (isShrinking) {
      scaleAlpha = clamp(this.options.scaleShrinkAlpha * dtFactor, 0.03, 0.25);
    } else {
      scaleAlpha = clamp(this.options.scaleGrowAlpha * dtFactor, 0.08, 0.45);
    }

    const ratioAlpha = clamp(this.options.ratioSmoothingAlpha * dtFactor, 0.04, 0.3);

    const smoothedShoulder = lerp(prev.shoulderWidth, measurements.shoulderWidth, scaleAlpha);
    const smoothedTorsoLen = lerp(
      prev.torsoLength,
      measurements.torsoLength,
      confidence.hipEstimated ? ratioAlpha : scaleAlpha,
    );
    const smoothedHipW = lerp(prev.hipWidth, measurements.hipWidth, ratioAlpha);
    const smoothedTorsoW = lerp(prev.torsoWidth, measurements.torsoWidth, scaleAlpha);
    const smoothedUpperArm = lerp(prev.upperArmLength, measurements.upperArmLength, ratioAlpha);
    const smoothedForearm = lerp(prev.forearmLength, measurements.forearmLength, ratioAlpha);
    const smoothedShoulderToHip = clamp(
      smoothedShoulder / Math.max(0.05, smoothedHipW),
      0.7,
      1.8,
    );
    const smoothedTorsoAspect = clamp(
      smoothedTorsoLen / Math.max(0.05, smoothedTorsoW),
      0.8,
      2.2,
    );

    const baselineAlpha = sustainedShift ? 0.35 : 0.06;
    this.profile.baselineShoulderWidth = lerp(
      this.profile.baselineShoulderWidth,
      smoothedShoulder,
      baselineAlpha,
    );
    this.profile.baselineTorsoLength = lerp(
      this.profile.baselineTorsoLength,
      smoothedTorsoLen,
      baselineAlpha,
    );

    this.profile.measurements = {
      shoulderWidth: smoothedShoulder,
      torsoLength: smoothedTorsoLen,
      torsoWidth: smoothedTorsoW,
      hipWidth: smoothedHipW,
      upperArmLength: smoothedUpperArm,
      forearmLength: smoothedForearm,
      shoulderToHipRatio: smoothedShoulderToHip,
      torsoAspectRatio: smoothedTorsoAspect,
      shoulderMidY: lerp(prev.shoulderMidY, measurements.shoulderMidY, scaleAlpha),
      yawRad: lerp(prev.yawRad, measurements.yawRad, clamp(0.35 * dtFactor, 0.1, 0.6)),
      confidence: { ...confidence },
    };
    this.profile.confidence = lerp(this.profile.confidence, confidence.overall, 0.25);
    this.profile.stableFrames += 1;
    this.profile.lastUpdatedMs = nowMs;

    if (sustainedShift) {
      this.profile.positionShiftFrames = 0;
    }

    return this.profile;
  }

  public getProfile(): BodyProfile {
    return this.profile;
  }

  public isInitialized(): boolean {
    return this.initialized;
  }

  public reset(): void {
    this.profile = this.createEmptyProfile();
    this.initialized = true;
  }

  public dispose(): void {
    this.disposed = true;
    this.profile = this.createEmptyProfile();
  }

  private createEmptyProfile(): BodyProfile {
    return {
      initialized: false,
      measurements: createDefaultBodyMeasurements(),
      baselineShoulderWidth: 0,
      baselineTorsoLength: 0,
      confidence: 0,
      stableFrames: 0,
      positionShiftFrames: 0,
      lastUpdatedMs: 0,
    };
  }
}

