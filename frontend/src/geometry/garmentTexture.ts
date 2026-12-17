import * as THREE from 'three';
import type { GarmentTemplateSpec } from './garmentTemplates';

const TEXTURE_SIZE = 512;

function hexToRgbaBytes(hex: string): [number, number, number, number] {
  const color = new THREE.Color(hex);
  return [
    Math.round(color.r * 255),
    Math.round(color.g * 255),
    Math.round(color.b * 255),
    255,
  ];
}

/**
 * Generates a procedural fabric texture with knit grain and chest graphic/stripe
 * to make UV alignment and 3D curvature clearly visible on the garment mesh.
 * Falls back to a DataTexture when Canvas 2D is unavailable (e.g. jsdom unit tests).
 */
export function createGarmentTexture(spec: GarmentTemplateSpec): THREE.Texture {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = TEXTURE_SIZE;
    canvas.height = TEXTURE_SIZE;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      // Base fabric fill
      ctx.fillStyle = spec.baseColor;
      ctx.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);

      // Subtle vertical + horizontal knit weave texture
      ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
      for (let y = 0; y < TEXTURE_SIZE; y += 6) {
        ctx.fillRect(0, y, TEXTURE_SIZE, 2);
      }
      ctx.fillStyle = 'rgba(0, 0, 0, 0.05)';
      for (let x = 0; x < TEXTURE_SIZE; x += 8) {
        ctx.fillRect(x, 0, 2, TEXTURE_SIZE);
      }

      // Subtle side-seam shading to accentuate cylindrical torso curvature
      const leftGrad = ctx.createLinearGradient(0, 0, TEXTURE_SIZE * 0.2, 0);
      leftGrad.addColorStop(0, 'rgba(0, 0, 0, 0.16)');
      leftGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = leftGrad;
      ctx.fillRect(0, 0, TEXTURE_SIZE * 0.2, TEXTURE_SIZE);

      const rightGrad = ctx.createLinearGradient(TEXTURE_SIZE * 0.8, 0, TEXTURE_SIZE, 0);
      rightGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      rightGrad.addColorStop(1, 'rgba(0, 0, 0, 0.16)');
      ctx.fillStyle = rightGrad;
      ctx.fillRect(TEXTURE_SIZE * 0.8, 0, TEXTURE_SIZE * 0.2, TEXTURE_SIZE);

      // Front chest design centered around u=0.5 (theta=0 on front center)
      // Note: Front center in our torso UV maps around u=0.0 / 1.0 or u=0.5;
      // see garmentBuilder.ts where u=0.5 corresponds to front center (+Z).
      const centerX = TEXTURE_SIZE * 0.5;
      ctx.fillStyle = spec.accentColor;
      ctx.fillRect(centerX - 110, 148, 220, 16);
      ctx.fillRect(centerX - 75, 174, 150, 7);

      // Template emblem badge on left chest
      ctx.beginPath();
      ctx.arc(centerX + 52, 118, 16, 0, Math.PI * 2);
      ctx.fillStyle = spec.accentColor;
      ctx.fill();

      // Hem stitching guide line
      ctx.fillStyle = spec.trimColor;
      ctx.fillRect(0, TEXTURE_SIZE - 26, TEXTURE_SIZE, 26);

      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.needsUpdate = true;
      return texture;
    }
  }

  // Fallback for headless test environments without 2D canvas context
  const [r, g, b, a] = hexToRgbaBytes(spec.baseColor);
  const data = new Uint8Array([r, g, b, a, r, g, b, a, r, g, b, a, r, g, b, a]);
  const fallbackTex = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat);
  fallbackTex.colorSpace = THREE.SRGBColorSpace;
  fallbackTex.needsUpdate = true;
  return fallbackTex;
}

