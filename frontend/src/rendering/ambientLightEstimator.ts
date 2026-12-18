const SAMPLE_SIZE = 16;
const SAMPLE_INTERVAL_MS = 500;
const SMOOTH_ALPHA = 0.2;

export interface AmbientLightEstimate {
  luminance: number;
  intensityScale: number;
  environmentIntensity: number;
  tintR: number;
  tintG: number;
  tintB: number;
  lightDirX: number;
  lightDirY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

const DEFAULT_ESTIMATE: AmbientLightEstimate = {
  luminance: 0.5,
  intensityScale: 1,
  environmentIntensity: 0.55,
  tintR: 1,
  tintG: 1,
  tintB: 1,
  lightDirX: 1.5,
  lightDirY: 3.2,
};

/**
 * Pure computation mapping sampled RGBA pixels into exposure, color-temperature,
 * and key-light quadrant direction (X, Y) multipliers for Three.js PBR lighting.
 */
export function computeAmbientLightEstimate(
  pixels: Uint8ClampedArray,
  gridSize = SAMPLE_SIZE,
): AmbientLightEstimate {
  const count = Math.floor(pixels.length / 4);
  if (count <= 0) {
    return { ...DEFAULT_ESTIMATE };
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let leftLumSum = 0;
  let rightLumSum = 0;
  let topLumSum = 0;
  let bottomLumSum = 0;
  let leftCount = 0;
  let rightCount = 0;
  let topCount = 0;
  let bottomCount = 0;

  const isSquareGrid = gridSize > 1 && count >= gridSize * gridSize;
  const cols = isSquareGrid ? gridSize : count;
  const rows = isSquareGrid ? gridSize : 1;

  for (let i = 0; i < count; i += 1) {
    const base = i * 4;
    const r = pixels[base] / 255;
    const g = pixels[base + 1] / 255;
    const b = pixels[base + 2] / 255;
    sumR += r;
    sumG += g;
    sumB += b;

    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const col = i % cols;
    const row = Math.floor(i / cols);

    if (col < cols * 0.5) {
      leftLumSum += lum;
      leftCount += 1;
    } else {
      rightLumSum += lum;
      rightCount += 1;
    }

    if (rows === 1 || row < rows * 0.5) {
      topLumSum += lum;
      topCount += 1;
    } else {
      bottomLumSum += lum;
      bottomCount += 1;
    }
  }

  const avgR = sumR / count;
  const avgG = sumG / count;
  const avgB = sumB / count;

  const luminance = clamp(0.2126 * avgR + 0.7152 * avgG + 0.0722 * avgB, 0.04, 0.96);
  const intensityScale = clamp(0.62 + luminance * 0.72, 0.62, 1.26);
  const environmentIntensity = clamp(0.38 + luminance * 0.44, 0.38, 0.78);

  const meanRgb = Math.max(0.08, (avgR + avgG + avgB) / 3);
  const tintR = lerp(1, clamp(avgR / meanRgb, 0.85, 1.12), 0.35);
  const tintG = lerp(1, clamp(avgG / meanRgb, 0.88, 1.08), 0.35);
  const tintB = lerp(1, clamp(avgB / meanRgb, 0.85, 1.12), 0.35);

  const leftAvg = leftCount > 0 ? leftLumSum / leftCount : luminance;
  const rightAvg = rightCount > 0 ? rightLumSum / rightCount : luminance;
  const topAvg = topCount > 0 ? topLumSum / topCount : luminance;
  const bottomAvg = bottomCount > 0 ? bottomLumSum / bottomCount : luminance;

  const lightDirX = clamp((rightAvg - leftAvg) * 10.0, -3.2, 3.2);
  const lightDirY = clamp(2.6 + (topAvg - bottomAvg) * 4.5, 1.2, 4.4);

  return {
    luminance,
    intensityScale,
    environmentIntensity,
    tintR,
    tintG,
    tintB,
    lightDirX,
    lightDirY,
  };
}

/**
 * Throttled (~2 Hz) webcam ambient brightness, key-light quadrant, and white-balance estimator.
 * Reuses a single 16x16 offscreen canvas so zero allocations occur per render frame.
 */
export class AmbientLightEstimator {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private lastSampleMs = -Infinity;
  private initialized = false;
  private current: AmbientLightEstimate = { ...DEFAULT_ESTIMATE };

  constructor() {
    if (typeof document !== 'undefined') {
      this.canvas = document.createElement('canvas');
      this.canvas.width = SAMPLE_SIZE;
      this.canvas.height = SAMPLE_SIZE;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }
  }

  public sample(video: HTMLVideoElement | null, nowMs: number): AmbientLightEstimate {
    if (
      !video ||
      !this.ctx ||
      video.readyState < 2 ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0
    ) {
      return this.current;
    }

    if (nowMs - this.lastSampleMs < SAMPLE_INTERVAL_MS) {
      return this.current;
    }
    this.lastSampleMs = nowMs;

    try {
      const sx = video.videoWidth * 0.14;
      const sy = video.videoHeight * 0.12;
      const sw = video.videoWidth * 0.72;
      const sh = video.videoHeight * 0.7;
      this.ctx.drawImage(video, sx, sy, sw, sh, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      const imageData = this.ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      const next = computeAmbientLightEstimate(imageData.data, SAMPLE_SIZE);

      if (!this.initialized) {
        this.current = next;
        this.initialized = true;
      } else {
        this.current = {
          luminance: lerp(this.current.luminance, next.luminance, SMOOTH_ALPHA),
          intensityScale: lerp(this.current.intensityScale, next.intensityScale, SMOOTH_ALPHA),
          environmentIntensity: lerp(
            this.current.environmentIntensity,
            next.environmentIntensity,
            SMOOTH_ALPHA,
          ),
          tintR: lerp(this.current.tintR, next.tintR, SMOOTH_ALPHA),
          tintG: lerp(this.current.tintG, next.tintG, SMOOTH_ALPHA),
          tintB: lerp(this.current.tintB, next.tintB, SMOOTH_ALPHA),
          lightDirX: lerp(this.current.lightDirX, next.lightDirX, SMOOTH_ALPHA),
          lightDirY: lerp(this.current.lightDirY, next.lightDirY, SMOOTH_ALPHA),
        };
      }
    } catch {
      // Keep last known estimate if browser refuses pixel readback
    }

    return this.current;
  }

  public reset(): void {
    this.lastSampleMs = -Infinity;
    this.initialized = false;
    this.current = { ...DEFAULT_ESTIMATE };
  }

  public dispose(): void {
    this.ctx = null;
    this.canvas = null;
  }
}
