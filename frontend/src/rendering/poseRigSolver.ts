import type { BoneDeformationAdjustment } from '../fitting/types';
import type { GarmentBoneMap } from '../geometry/garmentBuilder';
import type { GarmentTemplateSpec } from '../geometry/garmentTemplates';
import type { MappedLandmark, NormalizedLandmarkPoint } from '../types/ar';
import { TRACKED_LANDMARK_INDICES } from '../vision/config';
import type { GarmentPlacementResult } from './garmentPlacement';

const MIN_LIMB_LEN_SCENE = 0.06;
const LIMB_FORESHORTEN_RATIO = 0.16;
const HOLD_MISSING_FRAMES = 6;
const DECAY_ALPHA = 0.14;
const ANGLE_SMOOTH_ALPHA = 0.35;
const FORWARD_SMOOTH_ALPHA = 0.28;
const CHEST_PITCH_ALPHA = 0.22;

const LEFT_UPPER_MIN_RAD = -1.45;
const LEFT_UPPER_MAX_RAD = 1.85;
const RIGHT_UPPER_MIN_RAD = -1.85;
const RIGHT_UPPER_MAX_RAD = 1.45;
const CLAVICLE_MAX_RAD = 0.22;
const FOREARM_MAX_BEND_RAD = 1.45;
const ARM_FORWARD_MIN_RAD = -0.5;
const ARM_FORWARD_MAX_RAD = 0.92;
const CHEST_PITCH_MAX_RAD = 0.22;

export interface ArmRigState {
  initialized: boolean;
  upperAngle: number;
  forearmBend: number;
  forwardYaw: number;
  forearmYaw: number;
  missingElbowFrames: number;
  missingWristFrames: number;
}

export interface RigSolverState {
  left: ArmRigState;
  right: ArmRigState;
  chestPitchX: number;
}

function createArmRigState(): ArmRigState {
  return {
    initialized: false,
    upperAngle: 0,
    forearmBend: 0,
    forwardYaw: 0,
    forearmYaw: 0,
    missingElbowFrames: 0,
    missingWristFrames: 0,
  };
}

export function createRigSolverState(): RigSolverState {
  return {
    left: createArmRigState(),
    right: createArmRigState(),
    chestPitchX: 0,
  };
}

export function resetRigSolverState(state: RigSolverState): void {
  state.left.initialized = false;
  state.left.upperAngle = 0;
  state.left.forearmBend = 0;
  state.left.forwardYaw = 0;
  state.left.forearmYaw = 0;
  state.left.missingElbowFrames = 0;
  state.left.missingWristFrames = 0;

  state.right.initialized = false;
  state.right.upperAngle = 0;
  state.right.forearmBend = 0;
  state.right.forwardYaw = 0;
  state.right.forearmYaw = 0;
  state.right.missingElbowFrames = 0;
  state.right.missingWristFrames = 0;

  state.chestPitchX = 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function wrapAngleRad(angle: number): number {
  let wrapped = angle;
  while (wrapped > Math.PI) wrapped -= Math.PI * 2;
  while (wrapped < -Math.PI) wrapped += Math.PI * 2;
  return wrapped;
}

/**
 * Selects the equivalent angle (rawAngle + 2*k*PI) nearest to prevAngle so
 * arms crossing the +-PI atan2 seam never teleport between +up and -down.
 */
function unwrapNearestAngle(rawAngle: number, prevAngle: number): number {
  return prevAngle + wrapAngleRad(rawAngle - prevAngle);
}

function worldDeltaToLocalUnscaled(
  dx: number,
  dy: number,
  cosNegRoll: number,
  sinNegRoll: number,
  invScaleX: number,
  invScaleY: number,
  invCosYaw = 1,
): { x: number; y: number } {
  const lx = dx * cosNegRoll - dy * sinNegRoll;
  const ly = dx * sinNegRoll + dy * cosNegRoll;
  return {
    x: lx * invScaleX * invCosYaw,
    y: ly * invScaleY,
  };
}

export interface ArmChainLandmarks {
  shoulder: MappedLandmark;
  elbow: MappedLandmark;
  wrist: MappedLandmark;
  worldShoulder?: NormalizedLandmarkPoint;
  worldElbow?: NormalizedLandmarkPoint;
  worldWrist?: NormalizedLandmarkPoint;
}

function computeForwardReachAngle(
  start: NormalizedLandmarkPoint | undefined,
  end: NormalizedLandmarkPoint | undefined,
): number | null {
  if (
    !start ||
    !end ||
    !Number.isFinite(start.x) ||
    !Number.isFinite(start.y) ||
    !Number.isFinite(start.z) ||
    !Number.isFinite(end.x) ||
    !Number.isFinite(end.y) ||
    !Number.isFinite(end.z)
  ) {
    return null;
  }
  const len3d = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
  if (len3d < 0.08) {
    return null;
  }
  // In MediaPipe worldLandmarks, -Z points toward the camera.
  const forwardDz = -(end.z - start.z);
  return Math.asin(clamp(forwardDz / len3d, -0.78, 0.85));
}

function solveArmBones(
  side: 'left' | 'right',
  arm: ArmChainLandmarks,
  spec: GarmentTemplateSpec,
  minLimbLen: number,
  cosNegRoll: number,
  sinNegRoll: number,
  invScaleX: number,
  invScaleY: number,
  invCosYaw: number,
  armState: ArmRigState,
  shoulderBone: { rotation: { z: number } },
  upperArmBone: { rotation: { y: number; z: number; order: string } },
  forearmBone: { rotation: { y: number; z: number; order: string } },
): void {
  const restUpperAngle = side === 'left' ? spec.sleeveAngleRad : -spec.sleeveAngleRad;
  const minUpper = side === 'left' ? LEFT_UPPER_MIN_RAD : RIGHT_UPPER_MIN_RAD;
  const maxUpper = side === 'left' ? LEFT_UPPER_MAX_RAD : RIGHT_UPPER_MAX_RAD;

  const upperWorldDx = arm.elbow.x - arm.shoulder.x;
  const upperWorldDy = arm.elbow.y - arm.shoulder.y;
  const upperWorldLen = Math.hypot(upperWorldDx, upperWorldDy);
  const hasValidUpper = arm.shoulder.isValid && arm.elbow.isValid && upperWorldLen >= minLimbLen;

  let targetUpperAngle: number;
  if (!hasValidUpper) {
    armState.missingElbowFrames += 1;
    if (armState.initialized && armState.missingElbowFrames <= HOLD_MISSING_FRAMES) {
      targetUpperAngle = armState.upperAngle;
    } else if (armState.initialized) {
      targetUpperAngle = lerp(armState.upperAngle, restUpperAngle, DECAY_ALPHA);
    } else {
      targetUpperAngle = restUpperAngle;
    }
    armState.upperAngle = targetUpperAngle;
  } else {
    armState.missingElbowFrames = 0;
    const upperLocal = worldDeltaToLocalUnscaled(
      upperWorldDx,
      upperWorldDy,
      cosNegRoll,
      sinNegRoll,
      invScaleX,
      invScaleY,
      invCosYaw,
    );

    // Left arm bind direction is -X; right arm bind direction is +X
    const rawUpperAngle =
      side === 'left'
        ? Math.atan2(-upperLocal.y, -upperLocal.x)
        : Math.atan2(upperLocal.y, upperLocal.x);

    const continuousAngle = armState.initialized
      ? unwrapNearestAngle(rawUpperAngle, armState.upperAngle)
      : wrapAngleRad(rawUpperAngle);

    const clampedTarget = clamp(continuousAngle, minUpper, maxUpper);
    armState.upperAngle = armState.initialized
      ? lerp(armState.upperAngle, clampedTarget, ANGLE_SMOOTH_ALPHA)
      : clampedTarget;
    armState.initialized = true;
    targetUpperAngle = armState.upperAngle;
  }

  // Cap clavicle rotation to prevent armpit distortion on high overhead raises,
  // while preserving total arm orientation (shoulderRot + upperArmRot === targetUpperAngle)
  const shoulderRot = clamp(targetUpperAngle * 0.25, -CLAVICLE_MAX_RAD, CLAVICLE_MAX_RAD);
  shoulderBone.rotation.z = shoulderRot;
  upperArmBone.rotation.order = 'YZX';
  upperArmBone.rotation.z = targetUpperAngle - shoulderRot;

  // Apply 3D forward/back sleeve swing around Y from metric worldLandmarks (-Z = toward camera).
  // Left arm (-X) swings toward +Z with +Y rotation; Right arm (+X) swings toward +Z with -Y rotation.
  const forwardSign = side === 'left' ? 1 : -1;
  const rawUpperForward = hasValidUpper
    ? computeForwardReachAngle(arm.worldShoulder, arm.worldElbow)
    : null;
  if (rawUpperForward !== null) {
    const clampedForward = clamp(rawUpperForward, ARM_FORWARD_MIN_RAD, ARM_FORWARD_MAX_RAD);
    armState.forwardYaw = lerp(armState.forwardYaw, clampedForward, FORWARD_SMOOTH_ALPHA);
  } else {
    armState.forwardYaw = lerp(armState.forwardYaw, 0, DECAY_ALPHA);
  }
  upperArmBone.rotation.y = armState.forwardYaw * forwardSign;

  const foreWorldDx = arm.wrist.x - arm.elbow.x;
  const foreWorldDy = arm.wrist.y - arm.elbow.y;
  const foreWorldLen = Math.hypot(foreWorldDx, foreWorldDy);
  const hasValidForearm = hasValidUpper && arm.wrist.isValid && foreWorldLen >= minLimbLen;

  if (!hasValidForearm) {
    armState.missingWristFrames += 1;
    if (armState.initialized && armState.missingWristFrames <= HOLD_MISSING_FRAMES) {
      forearmBone.rotation.z = armState.forearmBend;
    } else if (armState.initialized) {
      armState.forearmBend = lerp(armState.forearmBend, 0, DECAY_ALPHA);
      armState.forearmYaw = lerp(armState.forearmYaw, 0, DECAY_ALPHA);
      forearmBone.rotation.z = armState.forearmBend;
      forearmBone.rotation.y = armState.forearmYaw * forwardSign;
    } else {
      armState.forearmBend = 0;
      armState.forearmYaw = 0;
      forearmBone.rotation.z = 0;
      forearmBone.rotation.y = 0;
    }
    return;
  }

  armState.missingWristFrames = 0;
  const foreLocal = worldDeltaToLocalUnscaled(
    foreWorldDx,
    foreWorldDy,
    cosNegRoll,
    sinNegRoll,
    invScaleX,
    invScaleY,
    invCosYaw,
  );

  const foreAngle =
    side === 'left'
      ? Math.atan2(-foreLocal.y, -foreLocal.x)
      : Math.atan2(foreLocal.y, foreLocal.x);

  const relativeBend = wrapAngleRad(foreAngle - targetUpperAngle);
  const clampedBend = clamp(relativeBend, -FOREARM_MAX_BEND_RAD, FOREARM_MAX_BEND_RAD);
  armState.forearmBend = lerp(armState.forearmBend, clampedBend, ANGLE_SMOOTH_ALPHA);
  forearmBone.rotation.order = 'YZX';
  forearmBone.rotation.z = armState.forearmBend;

  const rawForeForward = computeForwardReachAngle(arm.worldElbow, arm.worldWrist);
  if (rawForeForward !== null) {
    const relForeYaw = clamp(rawForeForward - armState.forwardYaw, -0.75, 0.85);
    armState.forearmYaw = lerp(armState.forearmYaw, relForeYaw, FORWARD_SMOOTH_ALPHA);
  } else {
    armState.forearmYaw = lerp(armState.forearmYaw, 0, DECAY_ALPHA);
  }
  forearmBone.rotation.y = armState.forearmYaw * forwardSign;
}

const SCRATCH_RIG_STATE = createRigSolverState();

/**
 * Phase 3 PoseRigSolver:
 * Updates the 10-bone garment skeleton (Root, Spine, Chest, Neck,
 * Left/RightShoulder, Left/RightUpperArm, Left/RightForearm) from smoothed
 * MediaPipe pose landmarks without per-frame allocations.
 */
interface BonePositionTarget {
  position: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => void };
  userData: Record<string, unknown>;
}

function getBaseBonePosition(bone: BonePositionTarget): { x: number; y: number; z: number } {
  const existing = bone.userData.baseBonePos as { x: number; y: number; z: number } | undefined;
  if (existing) {
    return existing;
  }
  const captured = { x: bone.position.x, y: bone.position.y, z: bone.position.z };
  bone.userData.baseBonePos = captured;
  return captured;
}

export function updateGarmentRigFromLandmarks(
  landmarks: ReadonlyArray<MappedLandmark>,
  placement: GarmentPlacementResult,
  spec: GarmentTemplateSpec,
  bones: GarmentBoneMap,
  rigState?: RigSolverState,
  worldLandmarks?: ReadonlyArray<NormalizedLandmarkPoint>,
  deformation?: BoneDeformationAdjustment,
): void {
  if (!placement.anchored) {
    return;
  }

  const leftShoulder = landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER];
  const rightShoulder = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER];
  if (!leftShoulder?.isValid || !rightShoulder?.isValid) {
    return;
  }

  const state = rigState ?? SCRATCH_RIG_STATE;
  if (!rigState) {
    resetRigSolverState(state);
  }

  const cosNegRoll = Math.cos(-placement.rotationZ);
  const sinNegRoll = Math.sin(-placement.rotationZ);
  const invScaleX = 1 / Math.max(0.05, placement.scale.x);
  const invScaleY = 1 / Math.max(0.05, placement.scale.y);
  const invCosYaw = 1 / Math.max(0.45, Math.abs(Math.cos(placement.rotationY)));
  const minLimbLen = Math.max(
    MIN_LIMB_LEN_SCENE,
    placement.shoulderWidthScene * LIMB_FORESHORTEN_RATIO,
  );

  // 1. Subtle Spine / Chest alignment when hips are visible
  const leftHip = landmarks[TRACKED_LANDMARK_INDICES.LEFT_HIP];
  const rightHip = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_HIP];
  if (leftHip?.isValid && rightHip?.isValid) {
    const sMidX = (leftShoulder.x + rightShoulder.x) * 0.5;
    const sMidY = (leftShoulder.y + rightShoulder.y) * 0.5;
    const hMidX = (leftHip.x + rightHip.x) * 0.5;
    const hMidY = (leftHip.y + rightHip.y) * 0.5;

    const spineLocal = worldDeltaToLocalUnscaled(
      sMidX - hMidX,
      sMidY - hMidY,
      cosNegRoll,
      sinNegRoll,
      invScaleX,
      invScaleY,
    );
    const spineSway = clamp(
      Math.atan2(-spineLocal.x, Math.max(0.1, spineLocal.y)) * 0.45,
      -0.25,
      0.25,
    );
    bones.Spine.rotation.z = spineSway;
    bones.Chest.rotation.z = -spineSway;

    const wLeftS = worldLandmarks?.[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER];
    const wRightS = worldLandmarks?.[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER];
    const wLeftH = worldLandmarks?.[TRACKED_LANDMARK_INDICES.LEFT_HIP];
    const wRightH = worldLandmarks?.[TRACKED_LANDMARK_INDICES.RIGHT_HIP];
    if (
      wLeftS &&
      wRightS &&
      wLeftH &&
      wRightH &&
      Number.isFinite(wLeftS.z) &&
      Number.isFinite(wRightS.z) &&
      Number.isFinite(wLeftH.z) &&
      Number.isFinite(wRightH.z)
    ) {
      const wMidSz = (wLeftS.z + wRightS.z) * 0.5;
      const wMidHz = (wLeftH.z + wRightH.z) * 0.5;
      const wMidSy = (wLeftS.y + wRightS.y) * 0.5;
      const wMidHy = (wLeftH.y + wRightH.y) * 0.5;
      const torsoMetric = Math.hypot(wMidSy - wMidHy, wMidSz - wMidHz);
      if (torsoMetric > 0.2) {
        const forwardLean = -(wMidSz - wMidHz);
        const rawPitch = clamp(
          Math.asin(clamp(forwardLean / torsoMetric, -0.32, 0.32)),
          -CHEST_PITCH_MAX_RAD,
          CHEST_PITCH_MAX_RAD,
        );
        state.chestPitchX = lerp(state.chestPitchX, rawPitch, CHEST_PITCH_ALPHA);
      }
    } else {
      state.chestPitchX = lerp(state.chestPitchX, 0, DECAY_ALPHA);
    }
    bones.Chest.rotation.x = state.chestPitchX;
  } else {
    bones.Spine.rotation.z = 0;
    bones.Chest.rotation.z = 0;
    state.chestPitchX = lerp(state.chestPitchX, 0, DECAY_ALPHA);
    bones.Chest.rotation.x = state.chestPitchX;
  }

  // 2. Subtle Neck tilt toward Nose (0)
  const nose = landmarks[TRACKED_LANDMARK_INDICES.NOSE];
  if (nose?.isValid) {
    const sMidX = (leftShoulder.x + rightShoulder.x) * 0.5;
    const sMidY = (leftShoulder.y + rightShoulder.y) * 0.5;
    const neckLocal = worldDeltaToLocalUnscaled(
      nose.x - sMidX,
      nose.y - sMidY,
      cosNegRoll,
      sinNegRoll,
      invScaleX,
      invScaleY,
    );
    bones.Neck.rotation.z = clamp(
      Math.atan2(-neckLocal.x, Math.max(0.08, neckLocal.y)) * 0.45,
      -0.32,
      0.32,
    );
  } else {
    bones.Neck.rotation.z = 0;
  }

  // 3. Dynamically pair screen-left (-X) and screen-right (+X) garment arms
  const leftElbow = landmarks[TRACKED_LANDMARK_INDICES.LEFT_ELBOW];
  const rightElbow = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW];
  const leftWrist = landmarks[TRACKED_LANDMARK_INDICES.LEFT_WRIST];
  const rightWrist = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_WRIST];

  const wLeftS = worldLandmarks?.[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER];
  const wRightS = worldLandmarks?.[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER];
  const wLeftE = worldLandmarks?.[TRACKED_LANDMARK_INDICES.LEFT_ELBOW];
  const wRightE = worldLandmarks?.[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW];
  const wLeftW = worldLandmarks?.[TRACKED_LANDMARK_INDICES.LEFT_WRIST];
  const wRightW = worldLandmarks?.[TRACKED_LANDMARK_INDICES.RIGHT_WRIST];

  const anatomicalLeftIsScreenLeft = leftShoulder.x <= rightShoulder.x;
  const screenLeftArm: ArmChainLandmarks = anatomicalLeftIsScreenLeft
    ? {
        shoulder: leftShoulder,
        elbow: leftElbow,
        wrist: leftWrist,
        worldShoulder: wLeftS,
        worldElbow: wLeftE,
        worldWrist: wLeftW,
      }
    : {
        shoulder: rightShoulder,
        elbow: rightElbow,
        wrist: rightWrist,
        worldShoulder: wRightS,
        worldElbow: wRightE,
        worldWrist: wRightW,
      };
  const screenRightArm: ArmChainLandmarks = anatomicalLeftIsScreenLeft
    ? {
        shoulder: rightShoulder,
        elbow: rightElbow,
        wrist: rightWrist,
        worldShoulder: wRightS,
        worldElbow: wRightE,
        worldWrist: wRightW,
      }
    : {
        shoulder: leftShoulder,
        elbow: leftElbow,
        wrist: leftWrist,
        worldShoulder: wLeftS,
        worldElbow: wLeftE,
        worldWrist: wLeftW,
      };

  solveArmBones(
    'left',
    screenLeftArm,
    spec,
    minLimbLen,
    cosNegRoll,
    sinNegRoll,
    invScaleX,
    invScaleY,
    invCosYaw,
    state.left,
    bones.LeftShoulder,
    bones.LeftUpperArm,
    bones.LeftForearm,
  );

  solveArmBones(
    'right',
    screenRightArm,
    spec,
    minLimbLen,
    cosNegRoll,
    sinNegRoll,
    invScaleX,
    invScaleY,
    invCosYaw,
    state.right,
    bones.RightShoulder,
    bones.RightUpperArm,
    bones.RightForearm,
  );

  // 4. Apply non-destructive fitting bone-scale and clavicle relief deformations
  const leftBase = getBaseBonePosition(bones.LeftShoulder);
  const rightBase = getBaseBonePosition(bones.RightShoulder);
  if (deformation) {
    bones.Chest.scale.set(
      deformation.chestScaleX,
      deformation.chestScaleY,
      deformation.chestScaleZ,
    );
    bones.Spine.scale.set(deformation.spineScaleX, 1, 1);
    bones.LeftShoulder.position.set(
      leftBase.x - deformation.shoulderSpreadDeltaX,
      leftBase.y + deformation.clavicleLiftY,
      leftBase.z,
    );
    bones.RightShoulder.position.set(
      rightBase.x + deformation.shoulderSpreadDeltaX,
      rightBase.y + deformation.clavicleLiftY,
      rightBase.z,
    );
    bones.LeftUpperArm.scale.set(
      deformation.sleeveLengthScale,
      deformation.sleeveRadiusScale,
      deformation.sleeveRadiusScale,
    );
    bones.RightUpperArm.scale.set(
      deformation.sleeveLengthScale,
      deformation.sleeveRadiusScale,
      deformation.sleeveRadiusScale,
    );
  } else {
    bones.Chest.scale.set(1, 1, 1);
    bones.Spine.scale.set(1, 1, 1);
    bones.LeftShoulder.position.set(leftBase.x, leftBase.y, leftBase.z);
    bones.RightShoulder.position.set(rightBase.x, rightBase.y, rightBase.z);
    bones.LeftUpperArm.scale.set(1, 1, 1);
    bones.RightUpperArm.scale.set(1, 1, 1);
  }
}
