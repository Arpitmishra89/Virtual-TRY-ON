import type { CameraError, CameraResolution } from '../types/ar';

export interface WebcamConfig {
  idealWidth: number;
  idealHeight: number;
  fallbackWidth: number;
  fallbackHeight: number;
  facingMode: 'user' | 'environment';
}

export const DEFAULT_WEBCAM_CONFIG: WebcamConfig = {
  idealWidth: 1280,
  idealHeight: 720,
  fallbackWidth: 640,
  fallbackHeight: 480,
  facingMode: 'user',
};

export interface WebcamStartResult {
  stream: MediaStream;
  resolution: CameraResolution;
  deviceLabel: string | null;
}

export interface WebcamCallbacks {
  onDisconnected?: (error: CameraError) => void;
  onMetadataLoaded?: (resolution: CameraResolution) => void;
}

/**
 * Maps DOM / MediaDevices errors into clear, user-facing CameraError objects.
 */
export function classifyCameraError(error: unknown): CameraError {
  if (error instanceof DOMException || (typeof error === 'object' && error !== null && 'name' in error)) {
    const errName = String((error as { name: unknown }).name);
    const errMessage =
      'message' in error && typeof (error as { message: unknown }).message === 'string'
        ? (error as { message: string }).message
        : undefined;

    switch (errName) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return {
          code: 'PERMISSION_DENIED',
          message: 'Camera permission was denied. Allow camera access in your browser settings and try again.',
          details: errMessage,
        };
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return {
          code: 'DEVICE_NOT_FOUND',
          message: 'No webcam device was detected. Connect a camera and try again.',
          details: errMessage,
        };
      case 'NotReadableError':
      case 'TrackStartError':
        return {
          code: 'DEVICE_IN_USE',
          message: 'The camera is currently in use by another application or could not be started.',
          details: errMessage,
        };
      default:
        return {
          code: 'UNKNOWN_ERROR',
          message: 'Failed to initialize webcam stream.',
          details: errMessage ? `${errName}: ${errMessage}` : errName,
        };
    }
  }

  return {
    code: 'UNKNOWN_ERROR',
    message: 'An unexpected error occurred while accessing the webcam.',
    details: error instanceof Error ? error.message : String(error),
  };
}

/**
 * Input Layer service managing browser webcam acquisition, resolution fallback,
 * disconnection events, and MediaStreamTrack disposal.
 */
export class WebcamService {
  private readonly config: WebcamConfig;
  private stream: MediaStream | null = null;
  private videoElement: HTMLVideoElement | null = null;
  private callbacks: WebcamCallbacks = {};
  private trackEndedListeners: Array<() => void> = [];

  constructor(config: Partial<WebcamConfig> = {}) {
    this.config = { ...DEFAULT_WEBCAM_CONFIG, ...config };
  }

  public isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices !== 'undefined' &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    );
  }

  public getStream(): MediaStream | null {
    return this.stream;
  }

  public async start(
    videoElement: HTMLVideoElement,
    callbacks: WebcamCallbacks = {},
    resolutionOverride?: { idealWidth: number; idealHeight: number },
  ): Promise<WebcamStartResult> {
    if (!this.isSupported()) {
      throw {
        code: 'UNSUPPORTED_BROWSER',
        message: 'This browser does not support webcam capture (navigator.mediaDevices.getUserMedia is unavailable).',
      } satisfies CameraError;
    }

    this.stop();
    this.videoElement = videoElement;
    this.callbacks = callbacks;

    const targetW = resolutionOverride?.idealWidth ?? this.config.idealWidth;
    const targetH = resolutionOverride?.idealHeight ?? this.config.idealHeight;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: targetW },
          height: { ideal: targetH },
          facingMode: this.config.facingMode,
        },
      });
    } catch (primaryError) {
      const shouldFallback =
        primaryError instanceof DOMException &&
        (primaryError.name === 'OverconstrainedError' || primaryError.name === 'ConstraintNotSatisfiedError');

      if (!shouldFallback) {
        throw classifyCameraError(primaryError);
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            width: { ideal: this.config.fallbackWidth },
            height: { ideal: this.config.fallbackHeight },
            facingMode: this.config.facingMode,
          },
        });
      } catch (fallbackError) {
        throw classifyCameraError(fallbackError);
      }
    }

    this.stream = stream;
    this.attachDisconnectHandlers(stream);

    videoElement.srcObject = stream;
    videoElement.playsInline = true;
    videoElement.muted = true;

    const resolution = await this.waitForVideoMetadata(videoElement, stream);
    this.callbacks.onMetadataLoaded?.(resolution);

    try {
      await videoElement.play();
    } catch (playError) {
      this.stop();
      throw classifyCameraError(playError);
    }

    const primaryTrack = stream.getVideoTracks()[0];
    const deviceLabel = primaryTrack?.label ? primaryTrack.label : null;

    return {
      stream,
      resolution,
      deviceLabel,
    };
  }

  public stop(): void {
    for (const detach of this.trackEndedListeners) {
      detach();
    }
    this.trackEndedListeners = [];

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }

    if (this.videoElement) {
      this.videoElement.pause();
      this.videoElement.srcObject = null;
      this.videoElement = null;
    }
  }

  private attachDisconnectHandlers(stream: MediaStream): void {
    for (const track of stream.getVideoTracks()) {
      const handleEnded = (): void => {
        if (this.stream !== stream) {
          return;
        }
        this.stop();
        this.callbacks.onDisconnected?.({
          code: 'STREAM_DISCONNECTED',
          message: 'Webcam stream ended unexpectedly. Check your camera connection and restart.',
        });
      };

      track.addEventListener('ended', handleEnded);
      this.trackEndedListeners.push(() => {
        track.removeEventListener('ended', handleEnded);
      });
    }
  }

  private waitForVideoMetadata(
    videoElement: HTMLVideoElement,
    stream: MediaStream,
  ): Promise<CameraResolution> {
    if (videoElement.videoWidth > 0 && videoElement.videoHeight > 0) {
      return Promise.resolve({
        width: videoElement.videoWidth,
        height: videoElement.videoHeight,
      });
    }

    return new Promise((resolve) => {
      let resolved = false;
      const finish = (): void => {
        if (resolved) {
          return;
        }
        resolved = true;
        videoElement.removeEventListener('loadedmetadata', onLoadedMetadata);
        const settings = stream.getVideoTracks()[0]?.getSettings();
        resolve({
          width: videoElement.videoWidth || settings?.width || this.config.fallbackWidth,
          height: videoElement.videoHeight || settings?.height || this.config.fallbackHeight,
        });
      };

      const onLoadedMetadata = (): void => {
        finish();
      };

      videoElement.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
      // Safety fallback in case loadedmetadata already fired or is delayed in headless tests
      setTimeout(finish, 1500);
    });
  }
}

