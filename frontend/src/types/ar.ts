export type CameraStatus =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'error';

export type CameraErrorCode =
  | 'UNSUPPORTED_BROWSER'
  | 'PERMISSION_DENIED'
  | 'DEVICE_NOT_FOUND'
  | 'DEVICE_IN_USE'
  | 'STREAM_DISCONNECTED'
  | 'UNKNOWN_ERROR';

export interface CameraError {
  code: CameraErrorCode;
  message: string;
  details?: string;
}

export interface CameraResolution {
  width: number;
  height: number;
}

export interface CameraState {
  status: CameraStatus;
  mirrored: boolean;
  resolution: CameraResolution | null;
  deviceLabel: string | null;
  error: CameraError | null;
}

export type PoseDelegate = 'GPU' | 'CPU';

export type PoseModelVariant = 'lite' | 'full';

export type PoseStatus = 'idle' | 'initializing' | 'ready' | 'error';

export type PoseErrorCode =
  | 'WASM_LOAD_FAILED'
  | 'MODEL_LOAD_FAILED'
  | 'GPU_FALLBACK_FAILED'
  | 'INFERENCE_FAILED';

export interface PoseError {
  code: PoseErrorCode;
  message: string;
  details?: string;
}

export interface NormalizedLandmarkPoint {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface MappedLandmark {
  index: number;
  x: number;
  y: number;
  z: number;
  ndcX: number;
  ndcY: number;
  mirroredX: number;
  visibility: number;
  isValid: boolean;
}

export interface TrackedKeypointStatus {
  index: number;
  label: string;
  visible: boolean;
  visibility: number;
}

export interface PoseMetrics {
  status: PoseStatus;
  modelVariant: PoseModelVariant;
  delegate: PoseDelegate | null;
  poseFps: number;
  inferenceMs: number;
  hasPose: boolean;
  visibleLandmarksCount: number;
  trackedKeypoints: TrackedKeypointStatus[];
}

export interface RendererMetrics {
  fps: number;
  width: number;
  height: number;
  dpr: number;
  contextLost: boolean;
}

export type GarmentTemplateId = 'crewneck' | 'oversized' | 'longsleeve';

export interface OneEuroFilterParams {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}

export interface GarmentMetrics {
  templateId: GarmentTemplateId;
  fitPreset: FitSize;
  fittingConfidence: number;
  visible: boolean;
  anchored: boolean;
  hipFallbackActive: boolean;
  shoulderWidthScene: number;
  yawDeg: number;
}

export interface OcclusionMetrics {
  enabled: boolean;
  leftForearmActive: boolean;
  rightForearmActive: boolean;
  neckActive: boolean;
  headActive: boolean;
  calibratedDepthValid: boolean;
}

export type SegmenterStatus = 'idle' | 'initializing' | 'ready' | 'disabled' | 'error';

export interface SegmentationMetrics {
  enabled: boolean;
  status: SegmenterStatus;
  delegate: PoseDelegate | null;
  segFps: number;
  inferenceMs: number;
  iosSafeguardActive: boolean;
}

export type QualityTier = 'high' | 'balanced' | 'low';
export type QualityTierMode = 'auto' | QualityTier;
export type FitSize = 'slim' | 'regular' | 'relaxed' | 'oversized';

export interface QualityProfile {
  tier: QualityTier;
  maxDpr: number;
  recommendedPoseModel: PoseModelVariant;
  segmenterStride: number;
  webcamIdealWidth: number;
  webcamIdealHeight: number;
}

export interface PerformanceMetrics {
  tier: QualityTier;
  tierMode: QualityTierMode;
  avgPoseInferenceMs: number;
  maxDprApplied: number;
  cachedCustomTextures: number;
}

export interface MerchantGarment {
  id: string;
  name: string;
  template_id: GarmentTemplateId;
  texture_url: string;
  thumbnail_url: string;
  dominant_color: string;
  width: number;
  height: number;
  created_at: string;
}
