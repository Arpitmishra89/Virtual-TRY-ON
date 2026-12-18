import {
  getGarmentTemplate,
  type GarmentTemplateSpec,
} from '../geometry/garmentTemplates';
import { TRACKED_LANDMARK_INDICES } from '../vision/config';
import { estimateBodyMeasurements } from './bodyMeasurements';
import { BodyProfileEstimator } from './bodyProfileEstimator';
import { solvePoseDeformation } from './deformationSolver';
import { resolveGarmentFitParameters } from './fitPresets';
import { NEUTRAL_BONE_DEFORMATION, solveGarmentFit } from './fitSolver';
import {
  applyGarmentConstraints,
  getGarmentConstraints,
  type ConstrainedFitOutput,
} from './garmentConstraints';
import type {
  FittingConfiguration,
  FittingLandmarks,
  FittingResult,
  FittingWorldLandmarks,
  GarmentFitPreset,
} from './types';

/**
 * React-independent Garment Fitting Engine coordinator.
 * Consumes pre-filtered MediaPipe landmarks from the Tracking Layer, stabilizes upper-body
 * measurements, applies fit presets & per-template constraints, and produces pose-dependent
 * scales and 10-bone deformation targets for GarmentPlacement & PoseRigSolver.
 */
export class FittingManager {
  private readonly profileEstimator: BodyProfileEstimator;
  private config: FittingConfiguration;
  private mirrored = true;
  private lastConstrainedFit: ConstrainedFitOutput | null = null;
  private currentResult: FittingResult;
  private initialized = false;
  private disposed = false;

  constructor(initialTemplateId: GarmentTemplateSpec['id'] = 'crewneck') {
    const template = getGarmentTemplate(initialTemplateId);
    this.config = {
      preset: 'regular',
      template,
      minReliableConfidence: 0.48,
      scaleGrowAlpha: 0.22,
      scaleShrinkAlpha: 0.08,
      ratioSmoothingAlpha: 0.12,
      positionShiftThreshold: 0.14,
      positionShiftRequiredFrames: 4,
    };
    this.profileEstimator = new BodyProfileEstimator({
      minReliableConfidence: this.config.minReliableConfidence,
      scaleGrowAlpha: this.config.scaleGrowAlpha,
      scaleShrinkAlpha: this.config.scaleShrinkAlpha,
      ratioSmoothingAlpha: this.config.ratioSmoothingAlpha,
      positionShiftThreshold: this.config.positionShiftThreshold,
      positionShiftRequiredFrames: this.config.positionShiftRequiredFrames,
    });
    this.currentResult = this.createEmptyResult();
  }

  public initialize(): void {
    this.disposed = false;
    this.profileEstimator.initialize();
    this.lastConstrainedFit = null;
    this.currentResult = this.createEmptyResult();
    this.initialized = true;
  }

  public setMirrored(mirrored: boolean): void {
    this.mirrored = mirrored;
  }

  public setFitPreset(preset: GarmentFitPreset): void {
    this.config.preset = preset;
  }

  public getFitPreset(): GarmentFitPreset {
    return this.config.preset;
  }

  public setGarment(template: GarmentTemplateSpec): void {
    if (this.config.template.id !== template.id) {
      this.config.template = template;
      // Clear cached scale output across template dimension switches while keeping body profile intact
      this.lastConstrainedFit = null;
    }
  }

  public update(
    landmarks: FittingLandmarks,
    worldLandmarks: FittingWorldLandmarks | undefined,
    deltaTimeSec: number,
  ): FittingResult {
    if (this.disposed) {
      return this.currentResult;
    }
    if (!this.initialized) {
      this.initialize();
    }

    const measurements = estimateBodyMeasurements(landmarks, worldLandmarks, this.mirrored);
    const armsRaised = this.detectArmsRaised(landmarks, measurements.shoulderWidth);
    const profile = this.profileEstimator.update(measurements, deltaTimeSec, armsRaised);

    const fitParams = resolveGarmentFitParameters(this.config.preset, this.config.template.id);
    const constraints = getGarmentConstraints(this.config.template.id);
    const rawFit = solveGarmentFit(profile, this.config.template, fitParams);
    const constrainedFit = applyGarmentConstraints(
      rawFit,
      measurements.confidence,
      this.lastConstrainedFit,
      constraints,
      deltaTimeSec,
    );

    if (profile.initialized) {
      this.lastConstrainedFit = constrainedFit;
    }

    const deformation = profile.initialized
      ? solvePoseDeformation(
          landmarks,
          profile.measurements.shoulderWidth,
          constrainedFit,
          fitParams,
          constraints,
        )
      : { ...NEUTRAL_BONE_DEFORMATION };

    this.currentResult = {
      templateId: this.config.template.id,
      preset: this.config.preset,
      ...constrainedFit,
      deformation,
      confidence: { ...measurements.confidence },
      profile,
    };
    return this.currentResult;
  }

  public getCurrentResult(): FittingResult {
    return this.currentResult;
  }

  public reset(): void {
    this.profileEstimator.reset();
    this.lastConstrainedFit = null;
    this.currentResult = this.createEmptyResult();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.profileEstimator.dispose();
    this.lastConstrainedFit = null;
  }

  private detectArmsRaised(landmarks: FittingLandmarks, shoulderWidth: number): boolean {
    if (shoulderWidth <= 0.05) {
      return false;
    }
    const ls = landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER];
    const rs = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER];
    const le = landmarks[TRACKED_LANDMARK_INDICES.LEFT_ELBOW];
    const re = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW];
    const lw = landmarks[TRACKED_LANDMARK_INDICES.LEFT_WRIST];
    const rw = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_WRIST];

    return Boolean(
      (ls?.isValid && le?.isValid && le.y > ls.y - shoulderWidth * 0.08) ||
        (rs?.isValid && re?.isValid && re.y > rs.y - shoulderWidth * 0.08) ||
        (ls?.isValid && lw?.isValid && lw.y > ls.y) ||
        (rs?.isValid && rw?.isValid && rw.y > rs.y),
    );
  }

  private createEmptyResult(): FittingResult {
    const profile = this.profileEstimator.getProfile();
    return {
      templateId: this.config.template.id,
      preset: this.config.preset,
      widthScale: 1,
      heightScale: 1,
      depthScale: 1,
      shoulderAdjustment: 0,
      torsoAdjustment: 0,
      sleeveLengthAdjustment: 0,
      sleeveRadiusAdjustment: 0,
      lengthAdjustment: 0,
      verticalAnchorShiftRatio: 0,
      deformation: { ...NEUTRAL_BONE_DEFORMATION },
      confidence: { ...profile.measurements.confidence },
      profile,
      constrained: false,
    };
  }
}

