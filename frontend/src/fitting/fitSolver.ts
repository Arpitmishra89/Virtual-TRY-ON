import {
  GARMENT_SHOULDER_FIT_MULTIPLIER,
  GARMENT_TORSO_HEIGHT_MULTIPLIER,
  type GarmentTemplateSpec,
} from '../geometry/garmentTemplates';
import type {
  BodyProfile,
  BoneDeformationAdjustment,
  GarmentFitParameters,
} from './types';

const CANONICAL_UPPER_ARM_RATIO = 0.78;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export const NEUTRAL_BONE_DEFORMATION: BoneDeformationAdjustment = {
  clavicleLiftY: 0,
  chestScaleX: 1,
  chestScaleY: 1,
  chestScaleZ: 1,
  spineScaleX: 1,
  shoulderSpreadDeltaX: 0,
  sleeveLengthScale: 1,
  sleeveRadiusScale: 1,
  armpitReliefRad: 0,
};

export interface UnconstrainedFitSolution {
  widthScale: number;
  heightScale: number;
  depthScale: number;
  shoulderAdjustment: number;
  torsoAdjustment: number;
  sleeveLengthAdjustment: number;
  sleeveRadiusAdjustment: number;
  lengthAdjustment: number;
  verticalAnchorShiftRatio: number;
}

/**
 * Core mathematical fitting model:
 * Separates shoulder/width proportions, torso length/aspect ratio, and arm sleeve scaling
 * instead of uniformly scaling the entire SkinnedMesh.
 */
export function solveGarmentFit(
  profile: BodyProfile,
  spec: GarmentTemplateSpec,
  fitParams: GarmentFitParameters,
): UnconstrainedFitSolution {
  const m = profile.measurements;
  if (!profile.initialized || m.shoulderWidth <= 0 || m.torsoLength <= 0) {
    return {
      widthScale: 1,
      heightScale: 1,
      depthScale: 1,
      shoulderAdjustment: 0,
      torsoAdjustment: 0,
      sleeveLengthAdjustment: 0,
      sleeveRadiusAdjustment: 0,
      lengthAdjustment: 0,
      verticalAnchorShiftRatio: 0,
    };
  }

  // 1. Base shoulder & torso proportions relative to template canonical dimensions
  const baseWidthScale =
    (m.shoulderWidth * GARMENT_SHOULDER_FIT_MULTIPLIER) / Math.max(0.2, spec.torsoWidth);
  const baseHeightScale =
    (m.torsoLength * GARMENT_TORSO_HEIGHT_MULTIPLIER) / Math.max(0.2, spec.torsoLength);

  // Reflect individual user torsoWidth-to-shoulderWidth balance
  const userChestToShoulder = clamp(m.torsoWidth / Math.max(0.05, m.shoulderWidth), 0.72, 1.15);
  const chestProportionFactor = 1 + (userChestToShoulder - 0.92) * 0.35;

  // 2. Apply non-uniform fit preset ease (width, torso drape, depth, and length independently)
  const shoulderAdjustment = fitParams.shoulderEase;
  const torsoAdjustment = fitParams.torsoEase + fitParams.widthAdjustment * 0.5;
  const lengthAdjustment = fitParams.lengthAdjustment;

  const widthScale = baseWidthScale * chestProportionFactor * (1 + torsoAdjustment * 0.65);
  const heightScale = baseHeightScale * (1 + lengthAdjustment);
  const depthScale = baseWidthScale * (1 + fitParams.chestDepthEase + fitParams.torsoEase * 0.35);

  // 3. Keep neckline pinned to collarbone when length increases so hem extends downward, not upward into chin
  const verticalAnchorShiftRatio = clamp(lengthAdjustment * 0.42, -0.025, 0.05);

  // 4. Sleeve adjustments driven by upper-arm-to-shoulder ratio + preset sleeve ease
  const userArmRatio = m.upperArmLength / Math.max(0.05, m.shoulderWidth);
  const sleeveLengthAdjustment = clamp(
    (userArmRatio - CANONICAL_UPPER_ARM_RATIO) * 0.4 + fitParams.sleeveEase * 0.55,
    -0.18,
    0.26,
  );
  const sleeveRadiusAdjustment = clamp(fitParams.sleeveEase, -0.15, 0.25);

  return {
    widthScale,
    heightScale,
    depthScale,
    shoulderAdjustment,
    torsoAdjustment,
    sleeveLengthAdjustment,
    sleeveRadiusAdjustment,
    lengthAdjustment,
    verticalAnchorShiftRatio,
  };
}

