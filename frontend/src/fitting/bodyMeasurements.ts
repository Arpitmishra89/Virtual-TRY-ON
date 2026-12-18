import {
  FALLBACK_TORSO_TO_SHOULDER_RATIO,
} from '../geometry/garmentTemplates';
import { computeTorsoYawFromWorldLandmarks } from '../rendering/garmentPlacement';
import type { MappedLandmark, NormalizedLandmarkPoint } from '../types/ar';
import { TRACKED_LANDMARK_INDICES } from '../vision/config';
import type { BodyMeasurements, FittingConfidence } from './types';

const LEFT_EAR_INDEX = 7;
const RIGHT_EAR_INDEX = 8;

const MIN_SHOULDER_WIDTH = 0.05;
const MAX_SHOULDER_WIDTH = 4.5;
const MIN_COS_YAW_DEPROJECT = 0.45;
const DEFAULT_SHOULDER_TO_HIP_RATIO = 1.18;
const DEFAULT_UPPER_ARM_TO_SHOULDER = 0.78;
const DEFAULT_FOREARM_TO_SHOULDER = 0.72;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function segmentLength2D(a: MappedLandmark | undefined, b: MappedLandmark | undefined): number | null {
  if (!a?.isValid || !b?.isValid) {
    return null;
  }
  const dist = Math.hypot(a.x - b.x, a.y - b.y);
  return Number.isFinite(dist) ? dist : null;
}

/**
 * Estimates 3D foreshortening compensation factor from metric worldLandmarks so reaching
 * arms forward toward the webcam does not make estimated arm length shrink artificially.
 */
function computeSegmentDepthDeforeshorten(
  wStart: NormalizedLandmarkPoint | undefined,
  wEnd: NormalizedLandmarkPoint | undefined,
): number {
  if (
    !wStart ||
    !wEnd ||
    !Number.isFinite(wStart.x) ||
    !Number.isFinite(wStart.y) ||
    !Number.isFinite(wStart.z) ||
    !Number.isFinite(wEnd.x) ||
    !Number.isFinite(wEnd.y) ||
    !Number.isFinite(wEnd.z)
  ) {
    return 1;
  }
  const xyLen = Math.hypot(wEnd.x - wStart.x, wEnd.y - wStart.y);
  const fullLen = Math.hypot(xyLen, wEnd.z - wStart.z);
  if (fullLen < 0.06 || xyLen < 0.02) {
    return 1;
  }
  return clamp(fullLen / xyLen, 1, 1.85);
}

export function createDefaultBodyMeasurements(): BodyMeasurements {
  return {
    shoulderWidth: 0,
    torsoLength: 0,
    torsoWidth: 0,
    hipWidth: 0,
    upperArmLength: 0,
    forearmLength: 0,
    shoulderToHipRatio: DEFAULT_SHOULDER_TO_HIP_RATIO,
    torsoAspectRatio: FALLBACK_TORSO_TO_SHOULDER_RATIO,
    shoulderMidY: 0,
    yawRad: 0,
    confidence: {
      overall: 0,
      shoulder: 0,
      torso: 0,
      arms: 0,
      hips: 0,
      isReliable: false,
      hipEstimated: true,
    },
  };
}

/**
 * Extracts relative upper-body measurements from mapped scene landmarks and optional
 * calibrated worldLandmarks. Rejects anatomically impossible frames safely.
 */
export function estimateBodyMeasurements(
  landmarks: ReadonlyArray<MappedLandmark>,
  worldLandmarks?: ReadonlyArray<NormalizedLandmarkPoint>,
  mirrored = true,
): BodyMeasurements {
  const leftShoulder = landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER];
  const rightShoulder = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER];

  if (!leftShoulder?.isValid || !rightShoulder?.isValid) {
    return createDefaultBodyMeasurements();
  }

  const projectedShoulderWidth = segmentLength2D(leftShoulder, rightShoulder);
  if (
    projectedShoulderWidth === null ||
    projectedShoulderWidth < MIN_SHOULDER_WIDTH ||
    projectedShoulderWidth > MAX_SHOULDER_WIDTH
  ) {
    return createDefaultBodyMeasurements();
  }

  const yawRad = computeTorsoYawFromWorldLandmarks(worldLandmarks, mirrored) ?? 0;
  const cosYaw = Math.max(MIN_COS_YAW_DEPROJECT, Math.abs(Math.cos(yawRad)));
  let shoulderWidth = projectedShoulderWidth / cosYaw;

  const shoulderMidY = (leftShoulder.y + rightShoulder.y) * 0.5;
  const nose = landmarks[TRACKED_LANDMARK_INDICES.NOSE];
  if (nose?.isValid && shoulderMidY > nose.y - shoulderWidth * 0.1) {
    // Reject hallucinated shoulders positioned above chin/nose
    return createDefaultBodyMeasurements();
  }

  const leftEar = landmarks[LEFT_EAR_INDEX];
  const rightEar = landmarks[RIGHT_EAR_INDEX];
  if (leftEar?.isValid && rightEar?.isValid) {
    const earSpan = segmentLength2D(leftEar, rightEar);
    if (earSpan !== null) {
      shoulderWidth = Math.max(shoulderWidth, earSpan * 1.85);
    }
  }
  shoulderWidth = clamp(shoulderWidth, MIN_SHOULDER_WIDTH, MAX_SHOULDER_WIDTH);

  const shoulderConfidence = clamp(
    Math.min(leftShoulder.visibility, rightShoulder.visibility),
    0,
    1,
  );

  // Hips & Torso Length
  const leftHip = landmarks[TRACKED_LANDMARK_INDICES.LEFT_HIP];
  const rightHip = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_HIP];
  const hasHips = Boolean(leftHip?.isValid && rightHip?.isValid);

  let torsoLength: number;
  let hipWidth: number;
  let hipConfidence: number;
  let hipEstimated: boolean;

  if (hasHips) {
    const shoulderMidX = (leftShoulder.x + rightShoulder.x) * 0.5;
    const hipMidX = (leftHip.x + rightHip.x) * 0.5;
    const hipMidY = (leftHip.y + rightHip.y) * 0.5;

    // Anatomically hips must sit below shoulders in Three.js (+Y up) coordinates
    if (hipMidY >= shoulderMidY - shoulderWidth * 0.35) {
      torsoLength = shoulderWidth * FALLBACK_TORSO_TO_SHOULDER_RATIO;
      hipWidth = shoulderWidth / DEFAULT_SHOULDER_TO_HIP_RATIO;
      hipConfidence = 0.35;
      hipEstimated = true;
    } else {
      const rawTorso = Math.hypot(shoulderMidX - hipMidX, shoulderMidY - hipMidY);
      torsoLength = clamp(rawTorso, shoulderWidth * 1.1, shoulderWidth * 1.85);

      const rawHipProj = segmentLength2D(leftHip, rightHip) ?? shoulderWidth * 0.84;
      const rawHipDeproj = rawHipProj / cosYaw;
      hipWidth = clamp(rawHipDeproj, shoulderWidth * 0.5, shoulderWidth * 1.35);
      hipConfidence = clamp(Math.min(leftHip.visibility, rightHip.visibility), 0, 1);
      hipEstimated = false;
    }
  } else {
    torsoLength = shoulderWidth * FALLBACK_TORSO_TO_SHOULDER_RATIO;
    hipWidth = shoulderWidth / DEFAULT_SHOULDER_TO_HIP_RATIO;
    hipConfidence = 0.45;
    hipEstimated = true;
  }

  // Torso width blends chest/shoulder frame with waist/hip frame
  const torsoWidth = clamp(shoulderWidth * 0.72 + hipWidth * 0.28, shoulderWidth * 0.65, shoulderWidth * 1.2);
  const shoulderToHipRatio = clamp(shoulderWidth / Math.max(1e-4, hipWidth), 0.7, 1.8);
  const torsoAspectRatio = clamp(torsoLength / Math.max(1e-4, torsoWidth), 0.8, 2.2);

  // Arms (Upper Arm & Forearm)
  const leftElbow = landmarks[TRACKED_LANDMARK_INDICES.LEFT_ELBOW];
  const rightElbow = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW];
  const leftWrist = landmarks[TRACKED_LANDMARK_INDICES.LEFT_WRIST];
  const rightWrist = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_WRIST];

  const leftUpperRaw = segmentLength2D(leftShoulder, leftElbow);
  const rightUpperRaw = segmentLength2D(rightShoulder, rightElbow);
  const leftUpper =
    leftUpperRaw !== null
      ? leftUpperRaw *
        computeSegmentDepthDeforeshorten(
          worldLandmarks?.[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER],
          worldLandmarks?.[TRACKED_LANDMARK_INDICES.LEFT_ELBOW],
        )
      : null;
  const rightUpper =
    rightUpperRaw !== null
      ? rightUpperRaw *
        computeSegmentDepthDeforeshorten(
          worldLandmarks?.[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER],
          worldLandmarks?.[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW],
        )
      : null;

  const upperSamples: number[] = [];
  if (leftUpper !== null) upperSamples.push(clamp(leftUpper, shoulderWidth * 0.45, shoulderWidth * 1.25));
  if (rightUpper !== null) upperSamples.push(clamp(rightUpper, shoulderWidth * 0.45, shoulderWidth * 1.25));

  const upperArmLength =
    upperSamples.length > 0
      ? upperSamples.reduce((a, b) => a + b, 0) / upperSamples.length
      : shoulderWidth * DEFAULT_UPPER_ARM_TO_SHOULDER;

  const leftForeRaw = segmentLength2D(leftElbow, leftWrist);
  const rightForeRaw = segmentLength2D(rightElbow, rightWrist);
  const leftFore =
    leftForeRaw !== null
      ? leftForeRaw *
        computeSegmentDepthDeforeshorten(
          worldLandmarks?.[TRACKED_LANDMARK_INDICES.LEFT_ELBOW],
          worldLandmarks?.[TRACKED_LANDMARK_INDICES.LEFT_WRIST],
        )
      : null;
  const rightFore =
    rightForeRaw !== null
      ? rightForeRaw *
        computeSegmentDepthDeforeshorten(
          worldLandmarks?.[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW],
          worldLandmarks?.[TRACKED_LANDMARK_INDICES.RIGHT_WRIST],
        )
      : null;

  const foreSamples: number[] = [];
  if (leftFore !== null) foreSamples.push(clamp(leftFore, shoulderWidth * 0.4, shoulderWidth * 1.15));
  if (rightFore !== null) foreSamples.push(clamp(rightFore, shoulderWidth * 0.4, shoulderWidth * 1.15));

  const forearmLength =
    foreSamples.length > 0
      ? foreSamples.reduce((a, b) => a + b, 0) / foreSamples.length
      : shoulderWidth * DEFAULT_FOREARM_TO_SHOULDER;

  const armSamplesCount = upperSamples.length + foreSamples.length;
  const armsConfidence = clamp(0.35 + (armSamplesCount / 4) * 0.65, 0, 1);
  const torsoConfidence = clamp(shoulderConfidence * 0.65 + hipConfidence * 0.35, 0, 1);
  const overallConfidence = clamp(
    shoulderConfidence * 0.45 + torsoConfidence * 0.35 + armsConfidence * 0.2,
    0,
    1,
  );

  const confidence: FittingConfidence = {
    overall: overallConfidence,
    shoulder: shoulderConfidence,
    torso: torsoConfidence,
    arms: armsConfidence,
    hips: hipConfidence,
    isReliable: shoulderConfidence >= 0.5 && overallConfidence >= 0.45,
    hipEstimated,
  };

  return {
    shoulderWidth,
    torsoLength,
    torsoWidth,
    hipWidth,
    upperArmLength,
    forearmLength,
    shoulderToHipRatio,
    torsoAspectRatio,
    shoulderMidY,
    yawRad,
    confidence,
  };
}

