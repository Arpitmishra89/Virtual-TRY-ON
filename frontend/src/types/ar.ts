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

export interface RendererMetrics {
  fps: number;
  width: number;
  height: number;
  dpr: number;
  contextLost: boolean;
}

