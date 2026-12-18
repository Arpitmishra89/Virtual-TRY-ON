import type { FittingResult } from '../fitting/types';
import {
  FALLBACK_TORSO_TO_SHOULDER_RATIO,
  GARMENT_SHOULDER_FIT_MULTIPLIER,
  GARMENT_TORSO_HEIGHT_MULTIPLIER,
  type GarmentTemplateSpec,
} from '../geometry/garmentTemplates';
import { OneEuroFilter1D } from '../tracking/oneEuroFilter';
import type { MappedLandmark, NormalizedLandmarkPoint } from '../types/ar';
import { TRACKED_LANDMARK_INDICES } from '../vision/config';

export interface GarmentPlacementResult {
  visible: boolean;
  anchored: boolean;
  hipFallbackActive: boolean;
  shoulderWidthScene: number;
  position: { x: number; y: number; z: number };
  rotationY: number;
  rotationZ: number;
  scale: { x: number; y: number; z: number };
}

export interface PlacementStabilityState {
  initialized: boolean;
  referenceShoulderWidth: number;
  smoothedCenterX: number;
  smoothedRollZ: number;
  yawFilter: OneEuroFilter1D;
}

export interface PlacementOptions {
  mirrored?: boolean;
  worldLandmarks?: ReadonlyArray<NormalizedLandmarkPoint>;
  timestampMs?: number;
  fitScaleMultiplier?: number;
  fittingResult?: FittingResult;
}

export function createGarmentPlacementResult(): GarmentPlacementResult {
  return {
    visible: false,
    anchored: false,
    hipFallbackActive: false,
    shoulderWidthScene: 0,
    position: { x: 0, y: 0, z: 0 },
    rotationY: 0,
    rotationZ: 0,
    scale: { x: 1, y: 1, z: 1 },
  };
}

export function createPlacementStabilityState(): PlacementStabilityState {
  return {
    initialized: false,
    referenceShoulderWidth: 0,
    smoothedCenterX: 0,
    smoothedRollZ: 0,
    yawFilter: new OneEuroFilter1D({ minCutoff: 0.9, beta: 0.05, dCutoff: 1.0 }),
  };
}

export function resetPlacementStabilityState(state: PlacementStabilityState): void {
  state.initialized = false;
  state.referenceShoulderWidth = 0;
  state.smoothedCenterX = 0;
  state.smoothedRollZ = 0;
  state.yawFilter.reset();
}

const LEFT_EAR_INDEX = 7;
const RIGHT_EAR_INDEX = 8;
const MIN_SHOULDER_WIDTH_SCENE = 0.05;
const SHRINK_DAMPING_RELAXED = 0.08;
const SHRINK_DAMPING_ARMS_RAISED = 0.005;
const GROW_DAMPING = 0.3;
const ROLL_SMOOTH_ALPHA = 0.25;
const MAX_YAW_RAD = 1.15; // ~66 deg side turn cap for monocular pose stability
const MIN_COS_YAW_DEPROJECT = 0.45;
const SCRATCH_STABILITY = createPlacementStabilityState();

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Computes shoulder yaw around Three.js Y axis from MediaPipe metric worldLandmarks (11, 12).
 * Uses only the unit shoulder direction vector (atan2(dz, dx)) rather than raw Z depth.
 */
export function computeTorsoYawFromWorldLandmarks(
  worldLandmarks: ReadonlyArray<NormalizedLandmarkPoint> | undefined,
  mirrored: boolean,
): number | null {
  if (!worldLandmarks || worldLandmarks.length <= TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER) {
    return null;
  }
  const wLeft = worldLandmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER];
  const wRight = worldLandmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER];
  if (
    !wLeft ||
    !wRight ||
    !Number.isFinite(wLeft.x) ||
    !Number.isFinite(wLeft.z) ||
    !Number.isFinite(wRight.x) ||
    !Number.isFinite(wRight.z)
  ) {
    return null;
  }

  const dx = wLeft.x - wRight.x;
  const dz = wLeft.z - wRight.z;
  if (Math.hypot(dx, dz) < 0.05) {
    return null;
  }

  // In MediaPipe worldLandmarks, -Z is closer to camera.
  // When mirrored=true, left shoulder (11) is on -X side of mesh -> +rotation.y brings -X closer (+Z).
  // When mirrored=false, left shoulder (11) is on +X side of mesh -> -rotation.y brings +X closer (+Z).
  const rawYaw = Math.atan2(dz, dx);
  const signedYaw = mirrored ? -rawYaw : rawYaw;
  return clamp(signedYaw, -MAX_YAW_RAD, MAX_YAW_RAD);
}

/**
 * Computes shoulder-based garment position, 3D yaw, roll orientation, and body-relative
 * scale from smoothed mapped landmarks into a preallocated GarmentPlacementResult.
 */
export function computeGarmentPlacement(
  landmarks: ReadonlyArray<MappedLandmark>,
  spec: GarmentTemplateSpec,
  out: GarmentPlacementResult,
  stabilityState?: PlacementStabilityState,
  options: PlacementOptions = {},
): GarmentPlacementResult {
  const leftShoulder = landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER];
  const rightShoulder = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER];

  if (!leftShoulder?.isValid || !rightShoulder?.isValid) {
    out.visible = false;
    out.anchored = false;
    out.hipFallbackActive = false;
    out.shoulderWidthScene = 0;
    out.rotationY = 0;
    return out;
  }

  const screenLeft = leftShoulder.x <= rightShoulder.x ? leftShoulder : rightShoulder;
  const screenRight = leftShoulder.x <= rightShoulder.x ? rightShoulder : leftShoulder;

  const dx = screenRight.x - screenLeft.x;
  const dy = screenRight.y - screenLeft.y;
  const projectedShoulderWidth = Math.hypot(dx, dy);

  if (projectedShoulderWidth < MIN_SHOULDER_WIDTH_SCENE || !Number.isFinite(projectedShoulderWidth)) {
    out.visible = false;
    out.anchored = false;
    out.hipFallbackActive = false;
    out.shoulderWidthScene = 0;
    out.rotationY = 0;
    return out;
  }

  const stability = stabilityState ?? SCRATCH_STABILITY;
  if (!stabilityState) {
    resetPlacementStabilityState(stability);
  }

  const mirrored = options.mirrored ?? true;
  const rawYaw = computeTorsoYawFromWorldLandmarks(options.worldLandmarks, mirrored);
  let yawY = 0;
  if (rawYaw !== null) {
    const ts = options.timestampMs ?? (typeof performance !== 'undefined' ? performance.now() : 0);
    yawY = stability.yawFilter.filter(rawYaw, ts);
  } else if (stability.yawFilter.hasState()) {
    stability.yawFilter.reset();
  }

  // De-project 2D shoulder span by cos(yawY) so turning sideways rotates the 3D mesh
  // instead of double-shrinking scaleX.
  const cosYaw = Math.max(MIN_COS_YAW_DEPROJECT, Math.abs(Math.cos(yawY)));
  let rawShoulderWidth = projectedShoulderWidth / cosYaw;

  // Anatomical sanity guards:
  // 1. Reject hallucinated shoulders placed on/above the nose/mouth line
  const shoulderMidX = (leftShoulder.x + rightShoulder.x) * 0.5;
  const shoulderMidY = (leftShoulder.y + rightShoulder.y) * 0.5;
  const nose = landmarks[TRACKED_LANDMARK_INDICES.NOSE];
  if (nose?.isValid && shoulderMidY > nose.y - rawShoulderWidth * 0.1) {
    out.visible = false;
    out.anchored = false;
    return out;
  }

  // 2. Prevent shoulder span collapsing narrower than head/ear proportions (~1.85 * earSpan)
  const leftEar = landmarks[LEFT_EAR_INDEX];
  const rightEar = landmarks[RIGHT_EAR_INDEX];
  if (leftEar?.isValid && rightEar?.isValid) {
    const earSpan = Math.hypot(leftEar.x - rightEar.x, leftEar.y - rightEar.y);
    rawShoulderWidth = Math.max(rawShoulderWidth, earSpan * 1.85);
  }

  const leftElbow = landmarks[TRACKED_LANDMARK_INDICES.LEFT_ELBOW];
  const rightElbow = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW];
  const leftWrist = landmarks[TRACKED_LANDMARK_INDICES.LEFT_WRIST];
  const rightWrist = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_WRIST];

  const armsRaised =
    Boolean(leftElbow?.isValid && leftElbow.y > leftShoulder.y - rawShoulderWidth * 0.08) ||
    Boolean(rightElbow?.isValid && rightElbow.y > rightShoulder.y - rawShoulderWidth * 0.08) ||
    Boolean(leftWrist?.isValid && leftWrist.y > leftShoulder.y) ||
    Boolean(rightWrist?.isValid && rightWrist.y > rightShoulder.y);

  if (!stability.initialized) {
    stability.initialized = true;
    stability.referenceShoulderWidth = rawShoulderWidth;
    stability.smoothedCenterX = shoulderMidX;
    stability.smoothedRollZ = clamp(Math.atan2(dy, dx) * (armsRaised ? 0.3 : 0.65), -0.35, 0.35);
  } else if (rawShoulderWidth >= stability.referenceShoulderWidth) {
    stability.referenceShoulderWidth = lerp(
      stability.referenceShoulderWidth,
      rawShoulderWidth,
      GROW_DAMPING,
    );
  } else {
    const isSuddenGlitchShrink = rawShoulderWidth < stability.referenceShoulderWidth * 0.6;
    const shrinkAlpha =
      armsRaised || isSuddenGlitchShrink ? SHRINK_DAMPING_ARMS_RAISED : SHRINK_DAMPING_RELAXED;
    stability.referenceShoulderWidth = lerp(
      stability.referenceShoulderWidth,
      rawShoulderWidth,
      shrinkAlpha,
    );
  }

  const effectiveShoulderWidth = armsRaised
    ? Math.max(rawShoulderWidth, stability.referenceShoulderWidth * 0.96)
    : Math.max(rawShoulderWidth, stability.referenceShoulderWidth * 0.88);

  // Stabilize horizontal torso center when arms are raised so unilateral shoulder
  // drift under backlight doesn't pull the shirt sideways into the center/off-chest.
  const targetCenterX =
    armsRaised && nose?.isValid && Math.abs(yawY) < 0.35
      ? lerp(shoulderMidX, nose.x, 0.3)
      : shoulderMidX;
  stability.smoothedCenterX = lerp(stability.smoothedCenterX, targetCenterX, armsRaised ? 0.35 : 0.65);
  const stableShoulderMidX = stability.smoothedCenterX;

  const rawRollZ = Math.atan2(dy, dx);
  const dampedTargetRoll = armsRaised
    ? clamp(rawRollZ * 0.3, -0.2, 0.2)
    : clamp(rawRollZ * 0.65, -0.35, 0.35);
  stability.smoothedRollZ = lerp(stability.smoothedRollZ, dampedTargetRoll, ROLL_SMOOTH_ALPHA);
  const rollZ = stability.smoothedRollZ;

  const leftHip = landmarks[TRACKED_LANDMARK_INDICES.LEFT_HIP];
  const rightHip = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_HIP];

  let torsoHeight: number;
  let hipFallbackActive: boolean;

  if (leftHip?.isValid && rightHip?.isValid) {
    const hipMidX = (leftHip.x + rightHip.x) * 0.5;
    const hipMidY = (leftHip.y + rightHip.y) * 0.5;
    const rawTorsoHeight = Math.hypot(stableShoulderMidX - hipMidX, shoulderMidY - hipMidY);
    const minTorso = effectiveShoulderWidth * 1.15;
    const maxTorso = effectiveShoulderWidth * 1.85;
    torsoHeight = Math.min(maxTorso, Math.max(minTorso, rawTorsoHeight));
    hipFallbackActive = false;
  } else {
    torsoHeight = effectiveShoulderWidth * FALLBACK_TORSO_TO_SHOULDER_RATIO;
    hipFallbackActive = true;
  }

  const fitResult = options.fittingResult;
  const useFittingResult = Boolean(fitResult && fitResult.profile.initialized);

  const fitMult = clamp(options.fitScaleMultiplier ?? 1, 0.8, 1.3);
  const scaleX = useFittingResult
    ? fitResult!.widthScale
    : ((effectiveShoulderWidth * GARMENT_SHOULDER_FIT_MULTIPLIER) / spec.torsoWidth) * fitMult;
  const scaleY = useFittingResult
    ? fitResult!.heightScale
    : (torsoHeight * GARMENT_TORSO_HEIGHT_MULTIPLIER) / spec.torsoLength;
  const scaleZ = useFittingResult ? fitResult!.depthScale : scaleX;

  const effectiveAnchorRatio =
    spec.shoulderAnchorYRatio + (useFittingResult ? fitResult!.verticalAnchorShiftRatio : 0);
  const shoulderAnchorWorldOffset = spec.torsoLength * effectiveAnchorRatio * scaleY;
  const anchorOffsetX = -Math.sin(rollZ) * shoulderAnchorWorldOffset;
  const anchorOffsetY = Math.cos(rollZ) * shoulderAnchorWorldOffset;

  out.visible = true;
  out.anchored = true;
  out.hipFallbackActive = useFittingResult
    ? fitResult!.confidence.hipEstimated
    : hipFallbackActive;
  out.shoulderWidthScene = useFittingResult
    ? fitResult!.profile.measurements.shoulderWidth
    : effectiveShoulderWidth;
  out.position.x = stableShoulderMidX - anchorOffsetX;
  out.position.y = shoulderMidY - anchorOffsetY;
  out.position.z = 0;
  out.rotationY = yawY;
  out.rotationZ = rollZ;
  out.scale.x = scaleX;
  out.scale.y = scaleY;
  out.scale.z = scaleZ;

  return out;
}
