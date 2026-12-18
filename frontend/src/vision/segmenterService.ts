import {
  FilesetResolver,
  ImageSegmenter,
} from '@mediapipe/tasks-vision';
import type { PoseDelegate, PoseError } from '../types/ar';
import {
  IMAGE_SEGMENTER_MODEL_URL,
  MEDIAPIPE_WASM_PATH,
  SEGMENTER_CLASS_MAP,
  SEGMENTER_FRAME_STRIDE,
  SEGMENTER_MASK_SIZE,
} from './config';

export interface SegmentationFrameResult {
  skipped: boolean;
  width: number;
  height: number;
  rgbaData: Uint8Array;
  inferenceMs: number;
}

export interface SegmenterServiceConfig {
  wasmBasePath: string;
  modelAssetPath: string;
  frameStride: number;
}

const DEFAULT_SEGMENTER_CONFIG: SegmenterServiceConfig = {
  wasmBasePath: MEDIAPIPE_WASM_PATH,
  modelAssetPath: IMAGE_SEGMENTER_MODEL_URL,
  frameStride: SEGMENTER_FRAME_STRIDE,
};

/**
 * Feature-detects iOS Safari (guarding against MediaPipe Issue #6142 where the GPU
 * delegate can scramble multiclass segmentation labels on iOS WebKit).
 */
export function isIosSafariBrowser(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
): boolean {
  const isIosDevice =
    /iPad|iPhone|iPod/i.test(userAgent) ||
    (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
  if (!isIosDevice) {
    return false;
  }
  const isSafariEngine =
    /WebKit/i.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent);
  return isSafariEngine;
}

function toErrorDetails(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Vision Layer wrapper for MediaPipe ImageSegmenter (selfie_multiclass_256x256).
 * Lazy-loaded after PoseLandmarker is live, throttled via frameStride, packs
 * confidence masks [hair, body-skin, face-skin, clothes] into a reusable RGBA buffer
 * without calling ctx.getImageData(), and closes MPMask results immediately.
 */
export class SegmenterService {
  private readonly config: SegmenterServiceConfig;
  private segmenter: ImageSegmenter | null = null;
  private activeDelegate: PoseDelegate | null = null;
  private initPromise: Promise<{ delegate: PoseDelegate }> | null = null;
  private iosSafeguardActive = false;

  private lastVideoTime = -1;
  private lastTimestampMs = -1;
  private frameCounter = 0;
  private disposed = false;

  private rgbaBuffer = new Uint8Array(SEGMENTER_MASK_SIZE * SEGMENTER_MASK_SIZE * 4);
  private bufferWidth = SEGMENTER_MASK_SIZE;
  private bufferHeight = SEGMENTER_MASK_SIZE;

  constructor(config: Partial<SegmenterServiceConfig> = {}) {
    this.config = { ...DEFAULT_SEGMENTER_CONFIG, ...config };
    this.iosSafeguardActive = isIosSafariBrowser();
  }

  public isReady(): boolean {
    return this.segmenter !== null && !this.disposed;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public isIosSafeguardActive(): boolean {
    return this.iosSafeguardActive;
  }

  public getActiveDelegate(): PoseDelegate | null {
    return this.activeDelegate;
  }

  public resetFrameTracking(): void {
    this.lastVideoTime = -1;
    this.frameCounter = 0;
  }

  public setFrameStride(stride: number): void {
    this.config.frameStride = Math.max(0, Math.round(stride));
  }

  public getFrameStride(): number {
    return this.config.frameStride;
  }

  public async init(preferredDelegate?: PoseDelegate): Promise<{ delegate: PoseDelegate }> {
    if (this.disposed) {
      throw {
        code: 'MODEL_LOAD_FAILED',
        message: 'SegmenterService has already been disposed.',
      } satisfies PoseError;
    }

    if (this.segmenter && this.activeDelegate) {
      return { delegate: this.activeDelegate };
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.initInternal(preferredDelegate);
    try {
      return await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private async initInternal(preferredDelegate?: PoseDelegate): Promise<{ delegate: PoseDelegate }> {
    let visionFileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
    try {
      visionFileset = await FilesetResolver.forVisionTasks(this.config.wasmBasePath);
    } catch (wasmErr) {
      throw {
        code: 'WASM_LOAD_FAILED',
        message: 'Failed to load MediaPipe Vision WASM assets for ImageSegmenter.',
        details: toErrorDetails(wasmErr),
      } satisfies PoseError;
    }

    if (this.disposed) {
      throw {
        code: 'MODEL_LOAD_FAILED',
        message: 'SegmenterService was disposed during WASM initialization.',
      } satisfies PoseError;
    }

    const forceCpu = preferredDelegate === 'CPU' || this.iosSafeguardActive;
    let gpuError: unknown = null;

    if (!forceCpu) {
      try {
        const segmenter = await ImageSegmenter.createFromOptions(visionFileset, {
          baseOptions: {
            modelAssetPath: this.config.modelAssetPath,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
        if (this.disposed) {
          segmenter.close();
          throw {
            code: 'MODEL_LOAD_FAILED',
            message: 'SegmenterService was disposed during GPU initialization.',
          } satisfies PoseError;
        }
        this.segmenter = segmenter;
        this.activeDelegate = 'GPU';
        return { delegate: 'GPU' };
      } catch (err) {
        if (this.disposed) {
          throw err;
        }
        gpuError = err;
      }
    }

    try {
      const segmenter = await ImageSegmenter.createFromOptions(visionFileset, {
        baseOptions: {
          modelAssetPath: this.config.modelAssetPath,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
      if (this.disposed) {
        segmenter.close();
        throw {
          code: 'MODEL_LOAD_FAILED',
          message: 'SegmenterService was disposed during CPU initialization.',
        } satisfies PoseError;
      }
      this.segmenter = segmenter;
      this.activeDelegate = 'CPU';
      return { delegate: 'CPU' };
    } catch (cpuError) {
      if (this.disposed) {
        throw cpuError;
      }
      const details = gpuError
        ? `GPU error: ${toErrorDetails(gpuError)} | CPU error: ${toErrorDetails(cpuError)}`
        : toErrorDetails(cpuError);

      throw {
        code: 'MODEL_LOAD_FAILED',
        message: 'Failed to initialize MediaPipe ImageSegmenter.',
        details,
      } satisfies PoseError;
    }
  }

  /**
   * Runs throttled segmentation (every `frameStride` new video frames) and packs
   * R=hair, G=body-skin, B=face-skin, A=clothes into a reusable Uint8Array.
   */
  public segmentFrame(video: HTMLVideoElement, nowMs: number): SegmentationFrameResult {
    if (!this.segmenter || this.disposed) {
      return {
        skipped: true,
        width: this.bufferWidth,
        height: this.bufferHeight,
        rgbaData: this.rgbaBuffer,
        inferenceMs: 0,
      };
    }

    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return {
        skipped: true,
        width: this.bufferWidth,
        height: this.bufferHeight,
        rgbaData: this.rgbaBuffer,
        inferenceMs: 0,
      };
    }

    const currentVideoTime = video.currentTime;
    if (currentVideoTime === this.lastVideoTime) {
      return {
        skipped: true,
        width: this.bufferWidth,
        height: this.bufferHeight,
        rgbaData: this.rgbaBuffer,
        inferenceMs: 0,
      };
    }

    this.lastVideoTime = currentVideoTime;
    this.frameCounter += 1;
    if (this.frameCounter % Math.max(1, this.config.frameStride) !== 1 && this.config.frameStride > 1) {
      return {
        skipped: true,
        width: this.bufferWidth,
        height: this.bufferHeight,
        rgbaData: this.rgbaBuffer,
        inferenceMs: 0,
      };
    }

    const monotonicTimestampMs =
      nowMs > this.lastTimestampMs ? nowMs : this.lastTimestampMs + 1;
    this.lastTimestampMs = monotonicTimestampMs;

    const startPerf = performance.now();
    let result: ReturnType<ImageSegmenter['segmentForVideo']> | null = null;
    try {
      result = this.segmenter.segmentForVideo(video, monotonicTimestampMs);
      const inferenceMs = performance.now() - startPerf;

      if (result.confidenceMasks && result.confidenceMasks.length >= 5) {
        const hairMask = result.confidenceMasks[SEGMENTER_CLASS_MAP.HAIR];
        const bodySkinMask = result.confidenceMasks[SEGMENTER_CLASS_MAP.BODY_SKIN];
        const faceSkinMask = result.confidenceMasks[SEGMENTER_CLASS_MAP.FACE_SKIN];
        const clothesMask = result.confidenceMasks[SEGMENTER_CLASS_MAP.CLOTHES];

        const w = hairMask.width;
        const h = hairMask.height;
        this.ensureBufferSize(w, h);

        const hairArr = hairMask.getAsFloat32Array();
        const bodyArr = bodySkinMask.getAsFloat32Array();
        const faceArr = faceSkinMask.getAsFloat32Array();
        const clothesArr = clothesMask.getAsFloat32Array();

        const pixelCount = Math.min(w * h, hairArr.length);
        for (let i = 0; i < pixelCount; i += 1) {
          const base = i * 4;
          this.rgbaBuffer[base] = Math.min(255, Math.max(0, Math.round(hairArr[i] * 255)));
          this.rgbaBuffer[base + 1] = Math.min(255, Math.max(0, Math.round(bodyArr[i] * 255)));
          this.rgbaBuffer[base + 2] = Math.min(255, Math.max(0, Math.round(faceArr[i] * 255)));
          this.rgbaBuffer[base + 3] = Math.min(255, Math.max(0, Math.round(clothesArr[i] * 255)));
        }
      } else if (result.categoryMask) {
        const catMask = result.categoryMask;
        const w = catMask.width;
        const h = catMask.height;
        this.ensureBufferSize(w, h);

        const catArr = catMask.getAsUint8Array();
        const pixelCount = Math.min(w * h, catArr.length);
        for (let i = 0; i < pixelCount; i += 1) {
          const cls = catArr[i];
          const base = i * 4;
          this.rgbaBuffer[base] = cls === SEGMENTER_CLASS_MAP.HAIR ? 255 : 0;
          this.rgbaBuffer[base + 1] = cls === SEGMENTER_CLASS_MAP.BODY_SKIN ? 255 : 0;
          this.rgbaBuffer[base + 2] = cls === SEGMENTER_CLASS_MAP.FACE_SKIN ? 255 : 0;
          this.rgbaBuffer[base + 3] = cls === SEGMENTER_CLASS_MAP.CLOTHES ? 255 : 0;
        }
      }

      return {
        skipped: false,
        width: this.bufferWidth,
        height: this.bufferHeight,
        rgbaData: this.rgbaBuffer,
        inferenceMs,
      };
    } catch (err) {
      throw {
        code: 'INFERENCE_FAILED',
        message: 'Image segmentation failed on the current video frame.',
        details: toErrorDetails(err),
      } satisfies PoseError;
    } finally {
      result?.close?.();
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.resetFrameTracking();
    this.activeDelegate = null;

    if (this.segmenter) {
      this.segmenter.close();
      this.segmenter = null;
    }
  }

  private ensureBufferSize(width: number, height: number): void {
    if (width <= 0 || height <= 0) {
      return;
    }
    if (width === this.bufferWidth && height === this.bufferHeight) {
      return;
    }
    this.bufferWidth = width;
    this.bufferHeight = height;
    this.rgbaBuffer = new Uint8Array(width * height * 4);
  }
}

