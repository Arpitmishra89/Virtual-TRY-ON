import * as THREE from 'three';
import type { GarmentTemplateSpec } from './garmentTemplates';

const TEXTURE_SIZE = 512;
const NORMAL_MAP_SIZE = 128;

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
 * Generates a tileable tangent-space cotton knit normal map so fabric catches
 * soft IBL and directional highlights realistically instead of looking like flat clay.
 */
export function createFabricNormalMap(): THREE.DataTexture {
  const size = NORMAL_MAP_SIZE;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // Fine V-shaped jersey knit stitch pattern + subtle micro weave
      const u = (x / size) * Math.PI * 16;
      const v = (y / size) * Math.PI * 16;
      const stitchX = Math.sin(u * 2 + Math.sin(v) * 0.6) * 0.22;
      const stitchY = Math.cos(v * 2) * 0.16 + Math.sin(u) * 0.08;

      const nx = stitchX;
      const ny = stitchY;
      const nz = Math.sqrt(Math.max(0.01, 1 - nx * nx - ny * ny));

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const normalTex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  normalTex.wrapS = THREE.RepeatWrapping;
  normalTex.wrapT = THREE.RepeatWrapping;
  normalTex.repeat.set(6, 6);
  normalTex.needsUpdate = true;
  return normalTex;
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

      // Soft upper-chest highlight and collarbone/neck contact AO gradient
      const chestGrad = ctx.createLinearGradient(0, 0, 0, TEXTURE_SIZE);
      chestGrad.addColorStop(0, 'rgba(0, 0, 0, 0.22)');
      chestGrad.addColorStop(0.12, 'rgba(0, 0, 0, 0.08)');
      chestGrad.addColorStop(0.28, 'rgba(255, 255, 255, 0.05)');
      chestGrad.addColorStop(0.66, 'rgba(0, 0, 0, 0.03)');
      chestGrad.addColorStop(1, 'rgba(0, 0, 0, 0.18)');
      ctx.fillStyle = chestGrad;
      ctx.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);

      // Subtle vertical + horizontal knit weave texture
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
      for (let y = 0; y < TEXTURE_SIZE; y += 4) {
        ctx.fillRect(0, y, TEXTURE_SIZE, 1);
      }
      ctx.fillStyle = 'rgba(0, 0, 0, 0.04)';
      for (let x = 0; x < TEXTURE_SIZE; x += 6) {
        ctx.fillRect(x, 0, 1, TEXTURE_SIZE);
      }

      // Subtle side-seam shading to accentuate cylindrical torso curvature
      const leftGrad = ctx.createLinearGradient(0, 0, TEXTURE_SIZE * 0.22, 0);
      leftGrad.addColorStop(0, 'rgba(0, 0, 0, 0.22)');
      leftGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = leftGrad;
      ctx.fillRect(0, 0, TEXTURE_SIZE * 0.22, TEXTURE_SIZE);

      const rightGrad = ctx.createLinearGradient(TEXTURE_SIZE * 0.78, 0, TEXTURE_SIZE, 0);
      rightGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      rightGrad.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
      ctx.fillStyle = rightGrad;
      ctx.fillRect(TEXTURE_SIZE * 0.78, 0, TEXTURE_SIZE * 0.22, TEXTURE_SIZE);

      // Front chest design centered around u=0.5 (theta=0 on front center)
      const centerX = TEXTURE_SIZE * 0.5;
      ctx.fillStyle = spec.accentColor;
      ctx.fillRect(centerX - 104, 152, 208, 12);
      ctx.fillRect(centerX - 68, 174, 136, 5);

      // Template emblem badge on left chest
      ctx.beginPath();
      ctx.arc(centerX + 52, 118, 14, 0, Math.PI * 2);
      ctx.fillStyle = spec.accentColor;
      ctx.fill();

      // Subtle twin-needle hem stitch guide
      ctx.fillStyle = spec.trimColor;
      ctx.fillRect(0, TEXTURE_SIZE - 22, TEXTURE_SIZE, 22);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.fillRect(0, TEXTURE_SIZE - 18, TEXTURE_SIZE, 1);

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

