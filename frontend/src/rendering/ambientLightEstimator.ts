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
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Pure computation mapping sampled RGBA chest-region pixels into subtle
 * exposure and room color-temperature multipliers for Three.js PBR lighting.
 */
export function computeAmbientLightEstimate(pixels: Uint8ClampedArray): AmbientLightEstimate {
  const count = Math.floor(pixels.length / 4);
  if (count <= 0) {
    return {
      luminance: 0.5,
      intensityScale: 1,
      environmentIntensity: 0.55,
      tintR: 1,
      tintG: 1,
      tintB: 1,
    };
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < count; i += 1) {
    const base = i * 4;
    sumR += pixels[base];
    sumG += pixels[base + 1];
    sumB += pixels[base + 2];
  }

  const avgR = sumR / (count * 255);
  const avgG = sumG / (count * 255);
  const avgB = sumB / (count * 255);

  const luminance = clamp(0.2126 * avgR + 0.7152 * avgG + 0.0722 * avgB, 0.04, 0.96);
  const intensityScale = clamp(0.62 + luminance * 0.72, 0.62, 1.26);
  const environmentIntensity = clamp(0.35 + luminance * 0.45, 0.35, 0.75);

  // Subtle room white-balance shift normalized by average channel strength so colored clothes don't overpower white garments
  const meanRgb = Math.max(0.08, (avgR + avgG + avgB) / 3);
  const tintR = lerp(1, clamp(avgR / meanRgb, 0.85, 1.12), 0.35);
  const tintG = lerp(1, clamp(avgG / meanRgb, 0.88, 1.08), 0.35);
  const tintB = lerp(1, clamp(avgB / meanRgb, 0.85, 1.12), 0.35);

  return {
    luminance,
    intensityScale,
    environmentIntensity,
    tintR,
    tintG,
    tintB,
  };
}

/**
 * Throttled (~2 Hz) webcam ambient brightness and color temperature estimator.
 * Reuses a tiny 16x16 offscreen canvas so zero allocations occur per render frame.
 */
export class AmbientLightEstimator {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private lastSampleMs = -Infinity;
  private initialized = false;
  private current: AmbientLightEstimate = {
    luminance: 0.5,
    intensityScale: 1,
    environmentIntensity: 0.55,
    tintR: 1,
    tintG: 1,
    tintB: 1,
  };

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
      // Sample mid-frame chest zone (ignoring ceiling lights & strong windows at frame edges)
      const sx = video.videoWidth * 0.25;
      const sy = video.videoHeight * 0.3;
      const sw = video.videoWidth * 0.5;
      const sh = video.videoHeight * 0.55;
      this.ctx.drawImage(video, sx, sy, sw, sh, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      const imageData = this.ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      const next = computeAmbientLightEstimate(imageData.data);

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
    this.current = {
      luminance: 0.5,
      intensityScale: 1,
      environmentIntensity: 0.55,
      tintR: 1,
      tintG: 1,
      tintB: 1,
    };
  }

  public dispose(): void {
    this.ctx = null;
    this.canvas = null;
  }
}

