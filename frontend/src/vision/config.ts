/**
 * Centralized Vision Layer configuration for Phase 1 Pose Detection.
 */
export const MEDIAPIPE_WASM_PATH =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';

export const POSE_LANDMARKER_LITE_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

export const POSE_LANDMARKER_FULL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

export const IMAGE_SEGMENTER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite';

export const SEGMENTER_MASK_SIZE = 256;

/** Run ImageSegmenter every Nth new video frame to preserve Pose + Render FPS. */
export const SEGMENTER_FRAME_STRIDE = 2;

export const SEGMENTER_CLASS_MAP = {
  BACKGROUND: 0,
  HAIR: 1,
  BODY_SKIN: 2,
  FACE_SKIN: 3,
  CLOTHES: 4,
  OTHERS: 5,
} as const;

export const POSE_LANDMARKER_OPTIONS = {
  runningMode: 'VIDEO' as const,
  numPoses: 1,
  minPoseDetectionConfidence: 0.5,
  minPosePresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
};

export const POSE_LANDMARK_COUNT = 33;

export const LANDMARK_MIN_VISIBILITY = 0.5;

/**
 * Minimum interval between pose inference attempts (ms).
 * Keeps pose inference decoupled from high-refresh displays (e.g., 120Hz/144Hz).
 */
export const POSE_INFERENCE_MIN_INTERVAL_MS = 16;

export const TRACKED_LANDMARK_INDICES = {
  NOSE: 0,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
} as const;

export const TRACKED_KEYPOINT_LIST: ReadonlyArray<{ index: number; label: string }> = [
  { index: TRACKED_LANDMARK_INDICES.NOSE, label: 'Nose (0)' },
  { index: TRACKED_LANDMARK_INDICES.LEFT_SHOULDER, label: 'L Shoulder (11)' },
  { index: TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER, label: 'R Shoulder (12)' },
  { index: TRACKED_LANDMARK_INDICES.LEFT_ELBOW, label: 'L Elbow (13)' },
  { index: TRACKED_LANDMARK_INDICES.RIGHT_ELBOW, label: 'R Elbow (14)' },
  { index: TRACKED_LANDMARK_INDICES.LEFT_WRIST, label: 'L Wrist (15)' },
  { index: TRACKED_LANDMARK_INDICES.RIGHT_WRIST, label: 'R Wrist (16)' },
  { index: TRACKED_LANDMARK_INDICES.LEFT_HIP, label: 'L Hip (23)' },
  { index: TRACKED_LANDMARK_INDICES.RIGHT_HIP, label: 'R Hip (24)' },
];

export const TRACKED_INDEX_SET: ReadonlySet<number> = new Set(
  TRACKED_KEYPOINT_LIST.map((item) => item.index),
);

