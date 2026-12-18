import type { MappedLandmark } from '../types/ar';
import { TRACKED_LANDMARK_INDICES } from '../vision/config';
import type { ConstrainedFitOutput } from './garmentConstraints';
import type {
  BoneDeformationAdjustment,
  GarmentConstraints,
  GarmentFitParameters,
} from './types';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function computeArmElevationRatio(
  shoulder: MappedLandmark | undefined,
  elbow: MappedLandmark | undefined,
  wrist: MappedLandmark | undefined,
  shoulderWidth: number,
): number {
  if (!shoulder?.isValid || shoulderWidth <= 0.05) {
    return 0;
  }
  const refY = wrist?.isValid
    ? Math.max(elbow?.isValid ? elbow.y : wrist.y, wrist.y)
    : elbow?.isValid
      ? elbow.y
      : shoulder.y - shoulderWidth * 0.4;

  // Map elbow/wrist elevation around shoulder line into [0, 1]
  return clamp((refY - (shoulder.y - shoulderWidth * 0.12)) / (shoulderWidth * 0.65), 0, 1);
}

/**
 * Computes lightweight pose-dependent bone deformation adjustments for the existing 10-bone
 * garment skeleton (no per-frame vertex CPU loops; compatible with procedural & GLB garments).
 */
export function solvePoseDeformation(
  landmarks: ReadonlyArray<MappedLandmark>,
  shoulderWidth: number,
  fit: ConstrainedFitOutput,
  fitParams: GarmentFitParameters,
  constraints: GarmentConstraints,
): BoneDeformationAdjustment {
  const leftShoulder = landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER];
  const rightShoulder = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER];
  const leftElbow = landmarks[TRACKED_LANDMARK_INDICES.LEFT_ELBOW];
  const rightElbow = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW];
  const leftWrist = landmarks[TRACKED_LANDMARK_INDICES.LEFT_WRIST];
  const rightWrist = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_WRIST];

  const leftRaise = computeArmElevationRatio(leftShoulder, leftElbow, leftWrist, shoulderWidth);
  const rightRaise = computeArmElevationRatio(
    rightShoulder,
    rightElbow,
    rightWrist,
    shoulderWidth,
  );
  const bilateralRaise = Math.min(leftRaise, rightRaise);
  const peakRaise = Math.max(leftRaise, rightRaise);

  // When both arms rise, expand chest & clavicle slightly so shoulders feel natural rather than pinched
  const chestRaiseExpand = bilateralRaise * 0.045;
  const maxTorsoDef = Math.min(constraints.maxTorsoDeformation, fitParams.maxDeformationRatio);
  const maxSleeveDef = Math.min(constraints.maxSleeveDeformation, fitParams.maxDeformationRatio);

  const chestScaleX = clamp(
    1 + fit.shoulderAdjustment * 0.25 + chestRaiseExpand,
    1 - maxTorsoDef * 0.5,
    1 + maxTorsoDef,
  );
  const chestScaleY = clamp(1 + bilateralRaise * 0.025, 0.96, 1.06);
  const chestScaleZ = clamp(1 + fitParams.chestDepthEase * 0.35, 0.88, 1.15);

  const spineScaleX = clamp(
    fitParams.waistTaperRatio + fit.torsoAdjustment * 0.15,
    1 - maxTorsoDef * 0.65,
    1 + maxTorsoDef,
  );

  const shoulderSpreadDeltaX = clamp(
    fit.shoulderAdjustment * 0.16,
    -constraints.maxShoulderExpansion * 0.18,
    constraints.maxShoulderExpansion * 0.25,
  );
  const clavicleLiftY = clamp(peakRaise * 0.022, 0, 0.03);

  const sleeveLengthScale = clamp(
    1 + fit.sleeveLengthAdjustment,
    1 - maxSleeveDef * 0.8,
    1 + maxSleeveDef,
  );
  const sleeveRadiusScale = clamp(
    1 + fit.sleeveRadiusAdjustment,
    1 - maxSleeveDef * 0.7,
    1 + maxSleeveDef,
  );
  const armpitReliefRad = clamp(peakRaise * 0.08, 0, 0.1);

  return {
    clavicleLiftY,
    chestScaleX,
    chestScaleY,
    chestScaleZ,
    spineScaleX,
    shoulderSpreadDeltaX,
    sleeveLengthScale,
    sleeveRadiusScale,
    armpitReliefRad,
  };
}

