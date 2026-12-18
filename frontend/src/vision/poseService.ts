import {
  FilesetResolver,
  PoseLandmarker,
  type Landmark,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import type { PoseDelegate, PoseError, PoseModelVariant } from '../types/ar';
import {
  MEDIAPIPE_WASM_PATH,
  POSE_INFERENCE_MIN_INTERVAL_MS,
  POSE_LANDMARKER_FULL_URL,
  POSE_LANDMARKER_LITE_URL,
  POSE_LANDMARKER_OPTIONS,
} from './config';

export interface PoseDetectionFrame {
  skipped: boolean;
  landmarks: NormalizedLandmark[];
  worldLandmarks: Landmark[];
  inferenceMs: number;
}

export interface PoseServiceConfig {
  wasmBasePath: string;
  modelAssetPath: string;
  modelVariant: PoseModelVariant;
  minInferenceIntervalMs: number;
}

const DEFAULT_POSE_SERVICE_CONFIG: PoseServiceConfig = {
  wasmBasePath: MEDIAPIPE_WASM_PATH,
  modelAssetPath: POSE_LANDMARKER_LITE_URL,
  modelVariant: 'lite',
  minInferenceIntervalMs: POSE_INFERENCE_MIN_INTERVAL_MS,
};

export function getPoseModelUrl(variant: PoseModelVariant): string {
  return variant === 'full' ? POSE_LANDMARKER_FULL_URL : POSE_LANDMARKER_LITE_URL;
}

function toErrorDetails(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Vision Layer wrapper for MediaPipe PoseLandmarker.
 * Handles WASM initialization, GPU->CPU delegate fallback, frame-change gating,
 * strictly monotonic timestamps, and resource cleanup.
 */
export class PoseService {
  private readonly config: PoseServiceConfig;
  private landmarker: PoseLandmarker | null = null;
  private activeDelegate: PoseDelegate | null = null;
  private initPromise: Promise<{ delegate: PoseDelegate }> | null = null;
  private lastVideoTime = -1;
  private lastTimestampMs = -1;
  private lastAttemptMs = -Infinity;
  private disposed = false;

  private modelVariant: PoseModelVariant;
  private modelAssetPath: string;

  constructor(config: Partial<PoseServiceConfig> = {}) {
    this.config = { ...DEFAULT_POSE_SERVICE_CONFIG, ...config };
    this.modelVariant = config.modelVariant ?? 'lite';
    this.modelAssetPath = config.modelAssetPath ?? getPoseModelUrl(this.modelVariant);
  }

  public isReady(): boolean {
    return this.landmarker !== null && !this.disposed;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public getActiveDelegate(): PoseDelegate | null {
    return this.activeDelegate;
  }

  public getModelVariant(): PoseModelVariant {
    return this.modelVariant;
  }

  public async setModelVariant(variant: PoseModelVariant): Promise<{ delegate: PoseDelegate }> {
    if (this.disposed) {
      throw {
        code: 'MODEL_LOAD_FAILED',
        message: 'PoseService has already been disposed.',
      } satisfies PoseError;
    }
    if (variant === this.modelVariant && this.landmarker && this.activeDelegate) {
      return { delegate: this.activeDelegate };
    }

    // Wait for any in-flight init before swapping models
    if (this.initPromise) {
      try {
        await this.initPromise;
      } catch {
        // Ignore previous init failure when switching model variant
      }
    }

    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
      this.activeDelegate = null;
    }
    this.resetFrameTracking();
    this.modelVariant = variant;
    this.modelAssetPath = getPoseModelUrl(variant);
    return this.init();
  }

  public resetFrameTracking(): void {
    this.lastVideoTime = -1;
    this.lastAttemptMs = -Infinity;
  }

  public async init(): Promise<{ delegate: PoseDelegate }> {
    if (this.disposed) {
      throw {
        code: 'MODEL_LOAD_FAILED',
        message: 'PoseService has already been disposed.',
      } satisfies PoseError;
    }

    if (this.landmarker && this.activeDelegate) {
      return { delegate: this.activeDelegate };
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.initInternal();
    try {
      return await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private async initInternal(): Promise<{ delegate: PoseDelegate }> {
    let visionFileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
    try {
      visionFileset = await FilesetResolver.forVisionTasks(this.config.wasmBasePath);
    } catch (wasmErr) {
      throw {
        code: 'WASM_LOAD_FAILED',
        message: 'Failed to load MediaPipe Vision WASM assets. Check your network connection.',
        details: toErrorDetails(wasmErr),
      } satisfies PoseError;
    }

    if (this.disposed) {
      throw {
        code: 'MODEL_LOAD_FAILED',
        message: 'PoseService was disposed during WASM initialization.',
      } satisfies PoseError;
    }

    let gpuError: unknown = null;
    try {
      const landmarker = await PoseLandmarker.createFromOptions(visionFileset, {
        baseOptions: {
          modelAssetPath: this.modelAssetPath,
          delegate: 'GPU',
        },
        ...POSE_LANDMARKER_OPTIONS,
      });
      if (this.disposed) {
        landmarker.close();
        throw {
          code: 'MODEL_LOAD_FAILED',
          message: 'PoseService was disposed during model initialization.',
        } satisfies PoseError;
      }
      this.landmarker = landmarker;
      this.activeDelegate = 'GPU';
      return { delegate: 'GPU' };
    } catch (err) {
      if (this.disposed) {
        throw err;
      }
      gpuError = err;
    }

    // Controlled CPU fallback if WebGL/GPU delegate fails on this device
    try {
      const landmarker = await PoseLandmarker.createFromOptions(visionFileset, {
        baseOptions: {
          modelAssetPath: this.modelAssetPath,
          delegate: 'CPU',
        },
        ...POSE_LANDMARKER_OPTIONS,
      });
      if (this.disposed) {
        landmarker.close();
        throw {
          code: 'MODEL_LOAD_FAILED',
          message: 'PoseService was disposed during CPU fallback initialization.',
        } satisfies PoseError;
      }
      this.landmarker = landmarker;
      this.activeDelegate = 'CPU';
      return { delegate: 'CPU' };
    } catch (cpuError) {
      if (this.disposed) {
        throw cpuError;
      }
      const details = `GPU error: ${toErrorDetails(gpuError)} | CPU error: ${toErrorDetails(cpuError)}`;
      const isModelFetchIssue =
        details.toLowerCase().includes('fetch') || details.toLowerCase().includes('network');

      throw {
        code: isModelFetchIssue ? 'MODEL_LOAD_FAILED' : 'GPU_FALLBACK_FAILED',
        message: isModelFetchIssue
          ? 'Failed to download the MediaPipe PoseLandmarker Lite model.'
          : 'Failed to initialize PoseLandmarker on both GPU and CPU delegates.',
        details,
      } satisfies PoseError;
    }
  }

  /**
   * Runs pose inference only when the video has an active frame whose currentTime
   * has advanced since the previous inference call.
   */
  public detectFrame(video: HTMLVideoElement, nowMs: number): PoseDetectionFrame {
    if (!this.landmarker || this.disposed) {
      return { skipped: true, landmarks: [], worldLandmarks: [], inferenceMs: 0 };
    }

    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return { skipped: true, landmarks: [], worldLandmarks: [], inferenceMs: 0 };
    }

    if (
      this.config.minInferenceIntervalMs > 0 &&
      nowMs >= this.lastAttemptMs &&
      nowMs - this.lastAttemptMs < this.config.minInferenceIntervalMs
    ) {
      return { skipped: true, landmarks: [], worldLandmarks: [], inferenceMs: 0 };
    }

    const currentVideoTime = video.currentTime;
    if (currentVideoTime === this.lastVideoTime) {
      return { skipped: true, landmarks: [], worldLandmarks: [], inferenceMs: 0 };
    }

    this.lastVideoTime = currentVideoTime;
    this.lastAttemptMs = nowMs;

    // MediaPipe VIDEO mode requires strictly monotonically increasing timestamps
    const monotonicTimestampMs =
      nowMs > this.lastTimestampMs ? nowMs : this.lastTimestampMs + 1;
    this.lastTimestampMs = monotonicTimestampMs;

    const startPerf = performance.now();
    try {
      const result = this.landmarker.detectForVideo(video, monotonicTimestampMs);
      const inferenceMs = performance.now() - startPerf;

      const landmarks = result.landmarks?.[0] ?? [];
      const worldLandmarks = result.worldLandmarks?.[0] ?? [];

      return {
        skipped: false,
        landmarks,
        worldLandmarks,
        inferenceMs,
      };
    } catch (inferenceError) {
      throw {
        code: 'INFERENCE_FAILED',
        message: 'Pose inference failed on the current video frame.',
        details: toErrorDetails(inferenceError),
      } satisfies PoseError;
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.resetFrameTracking();
    this.activeDelegate = null;

    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
  }
}
