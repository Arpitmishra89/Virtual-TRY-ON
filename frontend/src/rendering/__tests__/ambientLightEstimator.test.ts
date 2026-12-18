import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFabricNormalMap } from '../../geometry/garmentTexture';
import { computeAmbientLightEstimate } from '../ambientLightEstimator';

describe('ambientLightEstimator & procedural fabric normal map', () => {
  it('scales light intensity higher in bright scenes than dim scenes while keeping tint bounded', () => {
    const darkPixels = new Uint8ClampedArray([
      25, 25, 30, 255,
      30, 28, 32, 255,
    ]);
    const brightWarmPixels = new Uint8ClampedArray([
      235, 200, 145, 255,
      240, 205, 150, 255,
    ]);

    const darkEst = computeAmbientLightEstimate(darkPixels);
    const brightEst = computeAmbientLightEstimate(brightWarmPixels);

    expect(brightEst.luminance).toBeGreaterThan(darkEst.luminance);
    expect(brightEst.intensityScale).toBeGreaterThan(darkEst.intensityScale);
    expect(brightEst.environmentIntensity).toBeGreaterThan(darkEst.environmentIntensity);

    // Warm indoor cast should softly warm R over B while staying conservatively clamped
    expect(brightEst.tintR).toBeGreaterThan(brightEst.tintB);
    expect(brightEst.tintR).toBeLessThanOrEqual(1.12);
    expect(brightEst.tintB).toBeGreaterThanOrEqual(0.85);
  });

  it('generates a tiled RGBA DataTexture for procedural cotton knit normal mapping', () => {
    const normalMap = createFabricNormalMap();
    expect(normalMap).toBeInstanceOf(THREE.DataTexture);
    expect(normalMap.image.width).toBe(128);
    expect(normalMap.image.height).toBe(128);
    expect(normalMap.wrapS).toBe(THREE.RepeatWrapping);
    expect(normalMap.wrapT).toBe(THREE.RepeatWrapping);
    expect(normalMap.repeat.x).toBe(6);
    normalMap.dispose();
  });
});

