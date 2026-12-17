import {
  FALLBACK_TORSO_TO_SHOULDER_RATIO,
  GARMENT_SHOULDER_FIT_MULTIPLIER,
  GARMENT_TORSO_HEIGHT_MULTIPLIER,
  type GarmentTemplateSpec,
} from '../geometry/garmentTemplates';
import type { MappedLandmark } from '../types/ar';
import { TRACKED_LANDMARK_INDICES } from '../vision/config';

export interface GarmentPlacementResult {
  visible: boolean;
  anchored: boolean;
  hipFallbackActive: boolean;
  shoulderWidthScene: number;
  position: { x: number; y: number; z: number };
  rotationZ: number;
  scale: { x: number; y: number; z: number };
}

export function createGarmentPlacementResult(): GarmentPlacementResult {
  return {
    visible: false,
    anchored: false,
    hipFallbackActive: false,
    shoulderWidthScene: 0,
    position: { x: 0, y: 0, z: 0 },
    rotationZ: 0,
    scale: { x: 1, y: 1, z: 1 },
  };
}

const MIN_SHOULDER_WIDTH_SCENE = 0.05;

/**
 * Computes shoulder-based garment position, roll orientation, and body-relative scale
 * from smoothed mapped landmarks into a preallocated GarmentPlacementResult.
 *
 * Uses screen-ordered shoulders (leftmost -> rightmost) so shoulderRoll remains
 * upright regardless of horizontal mirroring.
 */
export function computeGarmentPlacement(
  landmarks: ReadonlyArray<MappedLandmark>,
  spec: GarmentTemplateSpec,
  out: GarmentPlacementResult,
): GarmentPlacementResult {
  const leftShoulder = landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER];
  const rightShoulder = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER];

  if (!leftShoulder?.isValid || !rightShoulder?.isValid) {
    out.visible = false;
    out.anchored = false;
    out.hipFallbackActive = false;
    out.shoulderWidthScene = 0;
    return out;
  }

  // Order screen-left vs screen-right shoulder so atan2 stays in [-PI/2, +PI/2]
  const screenLeft = leftShoulder.x <= rightShoulder.x ? leftShoulder : rightShoulder;
  const screenRight = leftShoulder.x <= rightShoulder.x ? rightShoulder : leftShoulder;

  const dx = screenRight.x - screenLeft.x;
  const dy = screenRight.y - screenLeft.y;
  const shoulderWidth = Math.hypot(dx, dy);

  if (shoulderWidth < MIN_SHOULDER_WIDTH_SCENE || !Number.isFinite(shoulderWidth)) {
    out.visible = false;
    out.anchored = false;
    out.hipFallbackActive = false;
    out.shoulderWidthScene = 0;
    return out;
  }

  const shoulderMidX = (leftShoulder.x + rightShoulder.x) * 0.5;
  const shoulderMidY = (leftShoulder.y + rightShoulder.y) * 0.5;
  const rollZ = Math.atan2(dy, dx);

  const leftHip = landmarks[TRACKED_LANDMARK_INDICES.LEFT_HIP];
  const rightHip = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_HIP];

  let torsoHeight: number;
  let hipFallbackActive: boolean;

  if (leftHip?.isValid && rightHip?.isValid) {
    const hipMidX = (leftHip.x + rightHip.x) * 0.5;
    const hipMidY = (leftHip.y + rightHip.y) * 0.5;
    const rawTorsoHeight = Math.hypot(shoulderMidX - hipMidX, shoulderMidY - hipMidY);
    const minTorso = shoulderWidth * 1.1;
    const maxTorso = shoulderWidth * 1.85;
    torsoHeight = Math.min(maxTorso, Math.max(minTorso, rawTorsoHeight));
    hipFallbackActive = false;
  } else {
    torsoHeight = shoulderWidth * FALLBACK_TORSO_TO_SHOULDER_RATIO;
    hipFallbackActive = true;
  }

  const scaleX = (shoulderWidth * GARMENT_SHOULDER_FIT_MULTIPLIER) / spec.torsoWidth;
  const scaleY = (torsoHeight * GARMENT_TORSO_HEIGHT_MULTIPLIER) / spec.torsoLength;
  const scaleZ = scaleX;

  // Align local shoulder anchor (0, shoulderAnchorY, 0) with shoulderMid under rollZ
  const shoulderAnchorWorldOffset = spec.torsoLength * spec.shoulderAnchorYRatio * scaleY;
  const anchorOffsetX = -Math.sin(rollZ) * shoulderAnchorWorldOffset;
  const anchorOffsetY = Math.cos(rollZ) * shoulderAnchorWorldOffset;

  out.visible = true;
  out.anchored = true;
  out.hipFallbackActive = hipFallbackActive;
  out.shoulderWidthScene = shoulderWidth;
  out.position.x = shoulderMidX - anchorOffsetX;
  out.position.y = shoulderMidY - anchorOffsetY;
  out.position.z = 0;
  out.rotationZ = rollZ;
  out.scale.x = scaleX;
  out.scale.y = scaleY;
  out.scale.z = scaleZ;

  return out;
}

