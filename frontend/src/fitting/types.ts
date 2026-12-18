import type { GarmentTemplateSpec } from '../geometry/garmentTemplates';
import type {
  FitSize,
  GarmentTemplateId,
  MappedLandmark,
  NormalizedLandmarkPoint,
} from '../types/ar';

export type GarmentFitPreset = FitSize;

/**
 * Per-region measurement confidence scores in [0, 1].
 * Note: all body measurements in this module are normalized camera/scene relative ratios,
 * NOT physical centimeter dimensions (monocular webcams cannot measure true absolute scale).
 */
export interface FittingConfidence {
  overall: number;
  shoulder: number;
  torso: number;
  arms: number;
  hips: number;
  isReliable: boolean;
  hipEstimated: boolean;
}

/**
 * Relative, dimensionless body proportions estimated from MediaPipe landmarks
 * in the Three.js camera plane and calibrated worldLandmarks.
 */
export interface BodyMeasurements {
  shoulderWidth: number;
  torsoLength: number;
  torsoWidth: number;
  hipWidth: number;
  upperArmLength: number;
  forearmLength: number;
  shoulderToHipRatio: number;
  torsoAspectRatio: number;
  shoulderMidY: number;
  yawRad: number;
  confidence: FittingConfidence;
}

/**
 * Temporally stabilized upper-body proportions maintained across frames.
 */
export interface BodyProfile {
  initialized: boolean;
  measurements: BodyMeasurements;
  baselineShoulderWidth: number;
  baselineTorsoLength: number;
  confidence: number;
  stableFrames: number;
  positionShiftFrames: number;
  lastUpdatedMs: number;
}

/**
 * Dimensionless ease and drape adjustments for a given garment fit preset.
 */
export interface GarmentFitParameters {
  preset: GarmentFitPreset;
  shoulderEase: number;
  torsoEase: number;
  sleeveEase: number;
  lengthAdjustment: number;
  widthAdjustment: number;
  chestDepthEase: number;
  waistTaperRatio: number;
  maxDeformationRatio: number;
}

/**
 * Safety bounds per garment template preventing extreme scaling or frame-to-frame pops.
 */
export interface GarmentConstraints {
  minWidthScale: number;
  maxWidthScale: number;
  minHeightScale: number;
  maxHeightScale: number;
  maxShoulderExpansion: number;
  maxSleeveDeformation: number;
  maxTorsoDeformation: number;
  maxFrameDelta: number;
}

/**
 * Lightweight bone-level adjustments consumed by PoseRigSolver without per-frame CPU vertex loops.
 */
export interface BoneDeformationAdjustment {
  clavicleLiftY: number;
  chestScaleX: number;
  chestScaleY: number;
  chestScaleZ: number;
  spineScaleX: number;
  shoulderSpreadDeltaX: number;
  sleeveLengthScale: number;
  sleeveRadiusScale: number;
  armpitReliefRad: number;
}

/**
 * Complete output produced each frame by FittingManager for placement and rigging.
 */
export interface FittingResult {
  templateId: GarmentTemplateId;
  preset: GarmentFitPreset;
  widthScale: number;
  heightScale: number;
  depthScale: number;
  shoulderAdjustment: number;
  torsoAdjustment: number;
  sleeveLengthAdjustment: number;
  sleeveRadiusAdjustment: number;
  lengthAdjustment: number;
  verticalAnchorShiftRatio: number;
  deformation: BoneDeformationAdjustment;
  confidence: FittingConfidence;
  profile: BodyProfile;
  constrained: boolean;
}

export interface FittingConfiguration {
  preset: GarmentFitPreset;
  template: GarmentTemplateSpec;
  minReliableConfidence: number;
  scaleGrowAlpha: number;
  scaleShrinkAlpha: number;
  ratioSmoothingAlpha: number;
  positionShiftThreshold: number;
  positionShiftRequiredFrames: number;
}

export type FittingLandmarks = ReadonlyArray<MappedLandmark>;
export type FittingWorldLandmarks = ReadonlyArray<NormalizedLandmarkPoint>;

