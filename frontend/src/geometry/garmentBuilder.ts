import * as THREE from 'three';
import type { GarmentTemplateId } from '../types/ar';
import { createGarmentTexture } from './garmentTexture';
import { getGarmentTemplate, type GarmentTemplateSpec } from './garmentTemplates';

export interface ProceduralGarmentResult {
  group: THREE.Group;
  spec: GarmentTemplateSpec;
  torsoMesh: THREE.Mesh;
  collarMesh: THREE.Mesh;
  leftSleeveMesh: THREE.Mesh;
  rightSleeveMesh: THREE.Mesh;
}

const TORSO_RADIAL_SEGMENTS = 32;
const TORSO_HEIGHT_SEGMENTS = 16;
const SLEEVE_RADIAL_SEGMENTS = 20;
const SLEEVE_LENGTH_SEGMENTS = 6;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Computes torso half-width and half-depth along normalized vertical coordinate v in [0, 1].
 */
export function evaluateTorsoProfile(
  spec: GarmentTemplateSpec,
  v: number,
): { rx: number; rz: number; y: number } {
  const halfH = spec.torsoLength / 2;
  const y = (v - 0.5) * spec.torsoLength;

  // Waist subtle taper around v = 0.35, chest peak at v = 0.78, shoulder slope to collar at v = 1.0
  let rx: number;
  if (v < 0.78) {
    const waistFactor = Math.sin((v / 0.78) * Math.PI) * 0.04;
    rx = lerp(spec.hemWidth / 2, spec.torsoWidth / 2, smoothstep(0, 0.78, v)) * (1 - waistFactor);
  } else {
    const shoulderT = smoothstep(0.78, 1.0, v);
    rx = lerp(spec.torsoWidth / 2, spec.collarRadius, shoulderT * shoulderT);
  }

  const depthTaper = v > 0.82 ? lerp(1, 0.72, smoothstep(0.82, 1.0, v)) : 1;
  const chestFullness = 1 + Math.sin(v * Math.PI) * 0.1;
  const rz = (spec.torsoDepth / 2) * depthTaper * chestFullness;

  return { rx, rz, y: Math.min(halfH, Math.max(-halfH, y)) };
}

/**
 * Builds the procedural torso BufferGeometry with consistent outward CCW winding,
 * scooped front crewneck collar opening, outward normals, and front-centered UVs (u=0.5 at +Z).
 */
export function buildTorsoGeometry(spec: GarmentTemplateSpec): THREE.BufferGeometry {
  const cols = TORSO_RADIAL_SEGMENTS + 1;
  const rows = TORSO_HEIGHT_SEGMENTS + 1;
  const vertexCount = cols * rows;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  for (let row = 0; row < rows; row += 1) {
    const v = row / TORSO_HEIGHT_SEGMENTS;
    const profile = evaluateTorsoProfile(spec, v);
    const necklineWeight = smoothstep(0.84, 1.0, v);

    for (let col = 0; col < cols; col += 1) {
      const u = col / TORSO_RADIAL_SEGMENTS;
      // theta = 0 at u = 0.5 (+Z front center), theta = +-PI at u = 0 / 1 (-Z back center)
      const theta = (u - 0.5) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      const x = profile.rx * sinT;
      const z = profile.rz * cosT;

      // Scoop front collar downward near +Z (cosT > 0)
      const frontFactor = Math.max(0, cosT);
      const y = profile.y - spec.collarDip * Math.pow(frontFactor, 1.65) * necklineWeight;

      const idx = row * cols + col;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  // Outward CCW winding: (+theta) x (+v) points outward along (+X) x (+Y) = +Z at front
  for (let row = 0; row < TORSO_HEIGHT_SEGMENTS; row += 1) {
    for (let col = 0; col < TORSO_RADIAL_SEGMENTS; col += 1) {
      const a = row * cols + col;
      const b = a + 1;
      const d = (row + 1) * cols + col;
      const c = d + 1;

      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Builds a collar ribbing band tracing the top neckline curve of the torso.
 */
export function buildCollarGeometry(spec: GarmentTemplateSpec): THREE.BufferGeometry {
  const cols = TORSO_RADIAL_SEGMENTS + 1;
  const rows = 2;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  const topProfile = evaluateTorsoProfile(spec, 1.0);
  const bandHeight = 0.045;

  for (let row = 0; row < rows; row += 1) {
    const vBand = row;
    const radiusBoost = row === 0 ? 1.06 : 1.0;
    const yOffset = row === 0 ? -bandHeight * 0.5 : bandHeight * 0.5;

    for (let col = 0; col < cols; col += 1) {
      const u = col / TORSO_RADIAL_SEGMENTS;
      const theta = (u - 0.5) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      const frontFactor = Math.max(0, cosT);

      const x = topProfile.rx * radiusBoost * sinT;
      const z = topProfile.rz * radiusBoost * cosT;
      const y = topProfile.y - spec.collarDip * Math.pow(frontFactor, 1.65) + yOffset;

      const idx = row * cols + col;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = vBand;
    }
  }

  for (let col = 0; col < TORSO_RADIAL_SEGMENTS; col += 1) {
    const a = col;
    const b = a + 1;
    const d = cols + col;
    const c = d + 1;

    indices.push(a, b, d);
    indices.push(b, c, d);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Builds a sleeve cylinder along +X (for right side; mirrored or rotated for left side)
 * with outward CCW winding, taper from shoulder socket to cuff, and clean UVs.
 */
export function buildSleeveGeometry(spec: GarmentTemplateSpec): THREE.BufferGeometry {
  const cols = SLEEVE_RADIAL_SEGMENTS + 1;
  const rows = SLEEVE_LENGTH_SEGMENTS + 1;
  const vertexCount = cols * rows;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  for (let row = 0; row < rows; row += 1) {
    const t = row / SLEEVE_LENGTH_SEGMENTS;
    const x = t * spec.sleeveLength;
    const radius = lerp(spec.sleeveRadius, spec.cuffRadius, smoothstep(0, 1, t));

    for (let col = 0; col < cols; col += 1) {
      const u = col / SLEEVE_RADIAL_SEGMENTS;
      const theta = u * Math.PI * 2;
      // Axis along +X: (+theta) in (Y, Z) -> y = r*cos(theta), z = -r*sin(theta)
      // dP/dtheta = (0, -sin, -cos), dP/dt = (+X, 0, 0)
      // Wait: check (+theta) x (+t): at theta=0 (y=+r, z=0), dP/dtheta = -Z, dP/dt = +X -> (-Z) x (+X) = -Y (inward)
      // So use z = +r*sin(theta), y = r*cos(theta): dP/dtheta = +Z, dP/dt = +X -> (+Z) x (+X) = +Y (OUTWARD!)
      const y = radius * Math.cos(theta);
      const z = radius * Math.sin(theta);

      const idx = row * cols + col;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = t;
    }
  }

  for (let row = 0; row < SLEEVE_LENGTH_SEGMENTS; row += 1) {
    for (let col = 0; col < SLEEVE_RADIAL_SEGMENTS; col += 1) {
      const a = row * cols + col;
      const b = a + 1;
      const d = (row + 1) * cols + col;
      const c = d + 1;

      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Generates a complete procedural T-shirt group (torso, collar trim, left & right sleeves)
 * for Phase 2 static anchoring and scaling.
 */
export function buildProceduralGarment(templateId: GarmentTemplateId): ProceduralGarmentResult {
  const spec = getGarmentTemplate(templateId);
  const group = new THREE.Group();
  group.name = `ProceduralGarment_${spec.id}`;

  const fabricTexture = createGarmentTexture(spec);
  const fabricMaterial = new THREE.MeshStandardMaterial({
    map: fabricTexture,
    roughness: spec.roughness,
    metalness: spec.metalness,
    side: THREE.DoubleSide,
  });

  const trimMaterial = new THREE.MeshStandardMaterial({
    color: spec.trimColor,
    roughness: Math.min(0.95, spec.roughness + 0.05),
    metalness: spec.metalness,
    side: THREE.DoubleSide,
  });

  const torsoGeometry = buildTorsoGeometry(spec);
  const torsoMesh = new THREE.Mesh(torsoGeometry, fabricMaterial);
  torsoMesh.name = 'Torso';
  group.add(torsoMesh);

  const collarGeometry = buildCollarGeometry(spec);
  const collarMesh = new THREE.Mesh(collarGeometry, trimMaterial);
  collarMesh.name = 'Collar';
  group.add(collarMesh);

  const sleeveGeometry = buildSleeveGeometry(spec);
  const sleeveSocketY = spec.torsoLength * spec.shoulderAnchorYRatio - spec.sleeveRadius * 0.42;
  const sleeveSocketX = spec.torsoWidth * 0.43;

  // Right sleeve (+X side)
  const rightSleeveMesh = new THREE.Mesh(sleeveGeometry, fabricMaterial);
  rightSleeveMesh.name = 'RightSleeve';
  rightSleeveMesh.position.set(sleeveSocketX, sleeveSocketY, 0);
  rightSleeveMesh.rotation.z = -spec.sleeveAngleRad;
  group.add(rightSleeveMesh);

  // Left sleeve (-X side): rotate 180 deg around Y and tilt downward
  const leftSleeveMesh = new THREE.Mesh(sleeveGeometry, fabricMaterial);
  leftSleeveMesh.name = 'LeftSleeve';
  leftSleeveMesh.position.set(-sleeveSocketX, sleeveSocketY, 0);
  leftSleeveMesh.rotation.order = 'ZYX';
  leftSleeveMesh.rotation.y = Math.PI;
  leftSleeveMesh.rotation.z = spec.sleeveAngleRad;
  group.add(leftSleeveMesh);

  return {
    group,
    spec,
    torsoMesh,
    collarMesh,
    leftSleeveMesh,
    rightSleeveMesh,
  };
}

export function setGarmentWireframe(group: THREE.Group, wireframe: boolean): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
      obj.material.wireframe = wireframe;
    }
  });
}

export function disposeGarmentGroup(group: THREE.Group): void {
  const disposedGeometries = new Set<THREE.BufferGeometry>();
  const disposedMaterials = new Set<THREE.Material>();
  const disposedTextures = new Set<THREE.Texture>();

  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry && !disposedGeometries.has(obj.geometry)) {
        disposedGeometries.add(obj.geometry);
        obj.geometry.dispose();
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || disposedMaterials.has(mat)) {
          continue;
        }
        disposedMaterials.add(mat);
        if (mat instanceof THREE.MeshStandardMaterial && mat.map && !disposedTextures.has(mat.map)) {
          disposedTextures.add(mat.map);
          mat.map.dispose();
        }
        mat.dispose();
      }
    }
  });
}

