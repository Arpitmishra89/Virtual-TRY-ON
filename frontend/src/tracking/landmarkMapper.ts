import type {
  MappedLandmark,
  NormalizedLandmarkPoint,
  TrackedKeypointStatus,
} from '../types/ar';
import {
  LANDMARK_MIN_VISIBILITY,
  POSE_LANDMARK_COUNT,
  TRACKED_KEYPOINT_LIST,
  TRACKED_LANDMARK_INDICES,
} from '../vision/config';

/**
 * Coordinate Mapping Specification (Phase 1):
 *
 * 1. MediaPipe Normalized Image Space:
 *    - Origin (0, 0) at top-left of the raw <video> frame.
 *    - x in [0, 1] left -> right; y in [0, 1] top -> bottom.
 *    - Note: MediaPipe runs on the unmirrored <video> stream.
 *
 * 2. Horizontal Mirroring:
 *    - When the displayed video uses CSS `scaleX(-1)`, visual screen X is flipped:
 *      mirroredX = mirrored ? 1 - x : x
 *
 * 3. Normalized Device Coordinates (NDC):
 *    - Origin (0, 0) at center of viewport; ndcX in [-1, 1] left -> right;
 *      ndcY in [-1, 1] bottom -> top (Y inverted relative to image space).
 *      ndcX = mirroredX * 2 - 1
 *      ndcY = 1 - y * 2
 *
 * 4. Three.js Camera Frustum Plane (z = planeZ, default 0):
 *    - For a PerspectiveCamera at (0, 0, cameraZ) with vertical FOV `fovDeg` and `aspect`:
 *      halfHeight = (cameraZ - planeZ) * tan(fovRad / 2)
 *      halfWidth  = halfHeight * aspect
 *      worldX = ndcX * halfWidth
 *      worldY = ndcY * halfHeight
 *      worldZ = planeZ
 *
 * Depth Note:
 *    MediaPipe normalized `z` and `worldLandmarks` metric depth are NOT directly
 *    equated to Three.js world Z in Phase 1. All projected landmarks sit on the
 *    calibrated `planeZ` until a calibrated depth transformation is introduced.
 */

export interface CameraFrustumDimensions {
  width: number;
  height: number;
  halfWidth: number;
  halfHeight: number;
}

export interface LandmarkProjectionParams {
  mirrored: boolean;
  frustumHalfWidth: number;
  frustumHalfHeight: number;
  planeZ?: number;
  minVisibility?: number;
}

export function computeCameraFrustumAtPlane(
  fovDeg: number,
  aspect: number,
  cameraZ: number,
  planeZ = 0,
): CameraFrustumDimensions {
  const safeAspect = aspect > 0 && Number.isFinite(aspect) ? aspect : 16 / 9;
  const distance = Math.max(0.01, Math.abs(cameraZ - planeZ));
  const fovRad = (fovDeg * Math.PI) / 180;
  const halfHeight = distance * Math.tan(fovRad / 2);
  const halfWidth = halfHeight * safeAspect;

  return {
    width: halfWidth * 2,
    height: halfHeight * 2,
    halfWidth,
    halfHeight,
  };
}

export function mirrorNormalizedX(x: number, mirrored: boolean): number {
  return mirrored ? 1 - x : x;
}

export function normalizedToNdc(normX: number, normY: number): { ndcX: number; ndcY: number } {
  return {
    ndcX: normX * 2 - 1,
    ndcY: 1 - normY * 2,
  };
}

export function isLandmarkValid(
  landmark: NormalizedLandmarkPoint | undefined,
  minVisibility = LANDMARK_MIN_VISIBILITY,
): boolean {
  if (!landmark) {
    return false;
  }
  if (!Number.isFinite(landmark.x) || !Number.isFinite(landmark.y)) {
    return false;
  }
  const vis = landmark.visibility ?? 1;
  if (!Number.isFinite(vis) || vis < minVisibility) {
    return false;
  }
  return true;
}

export function createMappedLandmarkBuffer(count = POSE_LANDMARK_COUNT): MappedLandmark[] {
  const buffer: MappedLandmark[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    buffer[i] = {
      index: i,
      x: 0,
      y: 0,
      z: 0,
      ndcX: 0,
      ndcY: 0,
      mirroredX: 0,
      visibility: 0,
      isValid: false,
    };
  }
  return buffer;
}

export function createTrackedKeypointsBuffer(): TrackedKeypointStatus[] {
  return TRACKED_KEYPOINT_LIST.map((item) => ({
    index: item.index,
    label: item.label,
    visible: false,
    visibility: 0,
  }));
}

export function mapNormalizedLandmarkToScene(
  index: number,
  landmark: NormalizedLandmarkPoint | undefined,
  params: LandmarkProjectionParams,
  target?: MappedLandmark,
): MappedLandmark {
  const out = target ?? {
    index,
    x: 0,
    y: 0,
    z: 0,
    ndcX: 0,
    ndcY: 0,
    mirroredX: 0,
    visibility: 0,
    isValid: false,
  };

  const minVisibility = params.minVisibility ?? LANDMARK_MIN_VISIBILITY;
  const planeZ = params.planeZ ?? 0;

  out.index = index;
  if (!landmark || !Number.isFinite(landmark.x) || !Number.isFinite(landmark.y)) {
    out.x = 0;
    out.y = 0;
    out.z = planeZ;
    out.ndcX = 0;
    out.ndcY = 0;
    out.mirroredX = 0;
    out.visibility = 0;
    out.isValid = false;
    return out;
  }

  const visibility = landmark.visibility ?? 1;
  const valid = isLandmarkValid(landmark, minVisibility);
  const mirroredX = mirrorNormalizedX(landmark.x, params.mirrored);
  const { ndcX, ndcY } = normalizedToNdc(mirroredX, landmark.y);

  out.mirroredX = mirroredX;
  out.ndcX = ndcX;
  out.ndcY = ndcY;
  out.x = ndcX * params.frustumHalfWidth;
  out.y = ndcY * params.frustumHalfHeight;
  out.z = planeZ;
  out.visibility = Number.isFinite(visibility) ? visibility : 0;
  out.isValid = valid;

  return out;
}

/**
 * Maps all MediaPipe landmarks into a preallocated MappedLandmark[] buffer
 * and returns the number of valid landmarks.
 */
export function mapPoseLandmarksToScene(
  landmarks: ReadonlyArray<NormalizedLandmarkPoint>,
  params: LandmarkProjectionParams,
  outBuffer: MappedLandmark[],
): number {
  let validCount = 0;
  const count = outBuffer.length;

  for (let i = 0; i < count; i += 1) {
    const mapped = mapNormalizedLandmarkToScene(i, landmarks[i], params, outBuffer[i]);
    if (mapped.isValid) {
      validCount += 1;
    }
  }

  return validCount;
}

export function updateTrackedKeypointsStatus(
  mappedLandmarks: ReadonlyArray<MappedLandmark>,
  outStatus: TrackedKeypointStatus[],
): void {
  for (let i = 0; i < TRACKED_KEYPOINT_LIST.length; i += 1) {
    const spec = TRACKED_KEYPOINT_LIST[i];
    const point = mappedLandmarks[spec.index];
    const target = outStatus[i];
    target.index = spec.index;
    target.label = spec.label;
    target.visible = Boolean(point?.isValid);
    target.visibility = point?.visibility ?? 0;
  }
}

export interface CalibratedDepthContext {
  valid: boolean;
  shoulderMidWorldZ: number;
  sceneUnitsPerMeter: number;
}

const MIN_WORLD_SHOULDER_SPAN_M = 0.18;
const MAX_WORLD_SHOULDER_SPAN_M = 0.65;
const MAX_CALIBRATED_DEPTH_OFFSET_SCENE = 2.0;

/**
 * Calibrates MediaPipe metric worldLandmarks Z into Three.js scene Z units
 * anchored at the chest plane (z = planeZ, default 0).
 *
 * MediaPipe worldLandmarks use -Z toward the camera, whereas Three.js uses +Z
 * toward the camera, so relative Z offsets are negated and scaled by
 * (shoulderWidthScene / worldShoulderSpanMeters).
 */
export function computeCalibratedDepthContext(
  worldLandmarks: ReadonlyArray<NormalizedLandmarkPoint> | undefined,
  shoulderWidthScene: number,
  out?: CalibratedDepthContext,
): CalibratedDepthContext {
  const target = out ?? {
    valid: false,
    shoulderMidWorldZ: 0,
    sceneUnitsPerMeter: 1,
  };

  if (
    !worldLandmarks ||
    worldLandmarks.length <= TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER ||
    shoulderWidthScene <= 0 ||
    !Number.isFinite(shoulderWidthScene)
  ) {
    target.valid = false;
    target.shoulderMidWorldZ = 0;
    target.sceneUnitsPerMeter = 1;
    return target;
  }

  const wLeft = worldLandmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER];
  const wRight = worldLandmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER];
  if (
    !wLeft ||
    !wRight ||
    !Number.isFinite(wLeft.x) ||
    !Number.isFinite(wLeft.y) ||
    !Number.isFinite(wLeft.z) ||
    !Number.isFinite(wRight.x) ||
    !Number.isFinite(wRight.y) ||
    !Number.isFinite(wRight.z)
  ) {
    target.valid = false;
    target.shoulderMidWorldZ = 0;
    target.sceneUnitsPerMeter = 1;
    return target;
  }

  const worldSpan = Math.hypot(wLeft.x - wRight.x, wLeft.y - wRight.y, wLeft.z - wRight.z);
  const clampedSpan = Math.min(MAX_WORLD_SHOULDER_SPAN_M, Math.max(MIN_WORLD_SHOULDER_SPAN_M, worldSpan));

  target.valid = true;
  target.shoulderMidWorldZ = (wLeft.z + wRight.z) * 0.5;
  target.sceneUnitsPerMeter = shoulderWidthScene / clampedSpan;
  return target;
}

/**
 * Converts a MediaPipe metric worldLandmark's Z coordinate into Three.js scene Z
 * relative to the chest plane (`planeZ = 0`). Positive return values are closer to camera.
 */
export function mapWorldDepthToSceneZ(
  worldLandmark: NormalizedLandmarkPoint | undefined,
  context: CalibratedDepthContext,
  planeZ = 0,
): number {
  if (!context.valid || !worldLandmark || !Number.isFinite(worldLandmark.z)) {
    return planeZ;
  }
  const offset = -(worldLandmark.z - context.shoulderMidWorldZ) * context.sceneUnitsPerMeter;
  const clampedOffset = Math.min(
    MAX_CALIBRATED_DEPTH_OFFSET_SCENE,
    Math.max(-MAX_CALIBRATED_DEPTH_OFFSET_SCENE, offset),
  );
  return planeZ + clampedOffset;
}

