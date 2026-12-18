import * as THREE from 'three';
import type { GarmentTemplateId } from '../types/ar';
import { createFabricNormalMap, createGarmentTexture } from './garmentTexture';
import { getGarmentTemplate, type GarmentTemplateSpec } from './garmentTemplates';

export const GARMENT_BONE_NAMES = [
  'Root',
  'Spine',
  'Chest',
  'Neck',
  'LeftShoulder',
  'LeftUpperArm',
  'LeftForearm',
  'RightShoulder',
  'RightUpperArm',
  'RightForearm',
] as const;

export type GarmentBoneName = (typeof GARMENT_BONE_NAMES)[number];

export const GARMENT_BONE_INDEX: Record<GarmentBoneName, number> = {
  Root: 0,
  Spine: 1,
  Chest: 2,
  Neck: 3,
  LeftShoulder: 4,
  LeftUpperArm: 5,
  LeftForearm: 6,
  RightShoulder: 7,
  RightUpperArm: 8,
  RightForearm: 9,
};

export interface GarmentBoneMap {
  Root: THREE.Bone;
  Spine: THREE.Bone;
  Chest: THREE.Bone;
  Neck: THREE.Bone;
  LeftShoulder: THREE.Bone;
  LeftUpperArm: THREE.Bone;
  LeftForearm: THREE.Bone;
  RightShoulder: THREE.Bone;
  RightUpperArm: THREE.Bone;
  RightForearm: THREE.Bone;
}

export interface ProceduralGarmentResult {
  group: THREE.Group;
  spec: GarmentTemplateSpec;
  skinnedMesh: THREE.SkinnedMesh;
  skeleton: THREE.Skeleton;
  bones: GarmentBoneMap;
  elbowOffsetCanonical: number;
}

const TORSO_RADIAL_SEGMENTS = 32;
const TORSO_HEIGHT_SEGMENTS = 16;
const SLEEVE_RADIAL_SEGMENTS = 20;
const SLEEVE_LENGTH_SEGMENTS = 18;
const ELBOW_OFFSET_CANONICAL = 0.48;

interface GeometryPartData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  skinIndices: Uint16Array;
  skinWeights: Float32Array;
  indices: number[];
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function writeNormalizedSkin4(
  skinIndices: Uint16Array,
  skinWeights: Float32Array,
  vertexIndex: number,
  i0: number,
  w0: number,
  i1 = 0,
  w1 = 0,
  i2 = 0,
  w2 = 0,
  i3 = 0,
  w3 = 0,
): void {
  const safe0 = Math.max(0, w0);
  const safe1 = Math.max(0, w1);
  const safe2 = Math.max(0, w2);
  const safe3 = Math.max(0, w3);
  const sum = safe0 + safe1 + safe2 + safe3;
  const inv = sum > 1e-6 ? 1 / sum : 1;

  const base = vertexIndex * 4;
  skinIndices[base] = i0;
  skinIndices[base + 1] = i1;
  skinIndices[base + 2] = i2;
  skinIndices[base + 3] = i3;

  if (sum <= 1e-6) {
    skinWeights[base] = 1;
    skinWeights[base + 1] = 0;
    skinWeights[base + 2] = 0;
    skinWeights[base + 3] = 0;
  } else {
    skinWeights[base] = safe0 * inv;
    skinWeights[base + 1] = safe1 * inv;
    skinWeights[base + 2] = safe2 * inv;
    skinWeights[base + 3] = safe3 * inv;
  }
}

function computeNormalsFromIndexedPart(
  positions: Float32Array,
  indices: ReadonlyArray<number>,
): Float32Array {
  const temp = new THREE.BufferGeometry();
  temp.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  temp.setIndex(Array.from(indices));
  temp.computeVertexNormals();
  const normAttr = temp.getAttribute('normal') as THREE.BufferAttribute;
  const normals = new Float32Array(normAttr.array);
  temp.dispose();
  return normals;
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

function buildTorsoPartData(spec: GarmentTemplateSpec): GeometryPartData {
  const cols = TORSO_RADIAL_SEGMENTS + 1;
  const rows = TORSO_HEIGHT_SEGMENTS + 1;
  const vertexCount = cols * rows;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const skinIndices = new Uint16Array(vertexCount * 4);
  const skinWeights = new Float32Array(vertexCount * 4);
  const indices: number[] = [];

  for (let row = 0; row < rows; row += 1) {
    const v = row / TORSO_HEIGHT_SEGMENTS;
    const profile = evaluateTorsoProfile(spec, v);
    const necklineWeight = smoothstep(0.84, 1.0, v);

    for (let col = 0; col < cols; col += 1) {
      const u = col / TORSO_RADIAL_SEGMENTS;
      const theta = (u - 0.5) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      const x = profile.rx * sinT;
      const z = profile.rz * cosT;
      const frontFactor = Math.max(0, cosT);
      const backDrop = Math.max(0, -cosT) * 0.035;
      const sideDrop = Math.abs(sinT) * 0.045;
      const y =
        profile.y -
        (spec.collarDip * Math.pow(frontFactor, 1.5) + backDrop + sideDrop) * necklineWeight;

      const idx = row * cols + col;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;

      // Skinning weights across Root -> Spine -> Chest -> Neck & lateral Shoulders
      const lateralStrength =
        smoothstep(spec.torsoWidth * 0.25, spec.torsoWidth * 0.48, Math.abs(x)) *
        smoothstep(0.55, 0.78, v) *
        (1 - smoothstep(0.88, 1.0, v)) *
        0.32;
      const shoulderBone =
        x < 0 ? GARMENT_BONE_INDEX.LeftShoulder : GARMENT_BONE_INDEX.RightShoulder;

      if (v < 0.35) {
        const wSpine = smoothstep(0.0, 0.35, v);
        writeNormalizedSkin4(
          skinIndices,
          skinWeights,
          idx,
          GARMENT_BONE_INDEX.Root,
          1 - wSpine,
          GARMENT_BONE_INDEX.Spine,
          wSpine,
        );
      } else if (v < 0.78) {
        const wChest = smoothstep(0.35, 0.75, v);
        const wSpine = 1 - wChest;
        writeNormalizedSkin4(
          skinIndices,
          skinWeights,
          idx,
          GARMENT_BONE_INDEX.Spine,
          wSpine * (1 - lateralStrength),
          GARMENT_BONE_INDEX.Chest,
          wChest * (1 - lateralStrength),
          shoulderBone,
          lateralStrength,
        );
      } else {
        const neckZone = 1 - smoothstep(spec.collarRadius * 0.9, spec.collarRadius * 1.65, Math.abs(x));
        const wNeck = smoothstep(0.84, 1.0, v) * neckZone * 0.75;
        const wChest = Math.max(0, 1 - wNeck - lateralStrength);
        writeNormalizedSkin4(
          skinIndices,
          skinWeights,
          idx,
          GARMENT_BONE_INDEX.Chest,
          wChest,
          GARMENT_BONE_INDEX.Neck,
          wNeck,
          shoulderBone,
          lateralStrength,
        );
      }
    }
  }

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

  return {
    positions,
    normals: computeNormalsFromIndexedPart(positions, indices),
    uvs,
    skinIndices,
    skinWeights,
    indices,
  };
}

function buildCollarPartData(spec: GarmentTemplateSpec): GeometryPartData {
  const cols = TORSO_RADIAL_SEGMENTS + 1;
  const rows = 2;
  const vertexCount = cols * rows;
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const skinIndices = new Uint16Array(vertexCount * 4);
  const skinWeights = new Float32Array(vertexCount * 4);
  const indices: number[] = [];

  const topProfile = evaluateTorsoProfile(spec, 1.0);
  const bandHeight = 0.03;

  for (let row = 0; row < rows; row += 1) {
    const vBand = row;
    const radiusBoost = row === 0 ? 1.05 : 0.99;
    const yOffset = row === 0 ? -bandHeight * 0.5 : bandHeight * 0.5;

    for (let col = 0; col < cols; col += 1) {
      const u = col / TORSO_RADIAL_SEGMENTS;
      const theta = (u - 0.5) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      const frontFactor = Math.max(0, cosT);
      const backDrop = Math.max(0, -cosT) * 0.035;
      const sideDrop = Math.abs(sinT) * 0.045;

      const x = topProfile.rx * radiusBoost * sinT;
      const z = topProfile.rz * radiusBoost * cosT;
      const y =
        topProfile.y -
        (spec.collarDip * Math.pow(frontFactor, 1.5) + backDrop + sideDrop) +
        yOffset;

      const idx = row * cols + col;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = vBand;

      const wNeck = row === 0 ? 0.65 : 0.9;
      writeNormalizedSkin4(
        skinIndices,
        skinWeights,
        idx,
        GARMENT_BONE_INDEX.Neck,
        wNeck,
        GARMENT_BONE_INDEX.Chest,
        1 - wNeck,
      );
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

  return {
    positions,
    normals: computeNormalsFromIndexedPart(positions, indices),
    uvs,
    skinIndices,
    skinWeights,
    indices,
  };
}

/**
 * Builds a T-pose sleeve part directly in garment bind-pose coordinates along -X (left) or +X (right).
 */
function buildSleevePartData(
  spec: GarmentTemplateSpec,
  side: 'left' | 'right',
): GeometryPartData {
  const cols = SLEEVE_RADIAL_SEGMENTS + 1;
  const rows = SLEEVE_LENGTH_SEGMENTS + 1;
  const vertexCount = cols * rows;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const skinIndices = new Uint16Array(vertexCount * 4);
  const skinWeights = new Float32Array(vertexCount * 4);
  const indices: number[] = [];

  const signX = side === 'left' ? -1 : 1;
  // Tuck inner sleeve root deep inside the torso chest wall (0.28 * torsoWidth)
  // so the sleeve cap never detaches from the shoulder when arms move.
  const innerOverlap = spec.torsoWidth * 0.15;
  const socketX = signX * (spec.torsoWidth * 0.28);
  const totalSleeveLen = innerOverlap + spec.sleeveLength;
  const socketY = spec.torsoLength * spec.shoulderAnchorYRatio - spec.sleeveRadius * 0.38;

  const shoulderIdx =
    side === 'left' ? GARMENT_BONE_INDEX.LeftShoulder : GARMENT_BONE_INDEX.RightShoulder;
  const upperArmIdx =
    side === 'left' ? GARMENT_BONE_INDEX.LeftUpperArm : GARMENT_BONE_INDEX.RightUpperArm;
  const forearmIdx =
    side === 'left' ? GARMENT_BONE_INDEX.LeftForearm : GARMENT_BONE_INDEX.RightForearm;

  for (let row = 0; row < rows; row += 1) {
    const t = row / SLEEVE_LENGTH_SEGMENTS;
    const distFromInner = t * totalSleeveLen;
    const distFromOuterSocket = Math.max(0, distFromInner - innerOverlap);
    const x = socketX + signX * distFromInner;
    // Start slightly narrower and flatter in Z inside the torso so the inner skirt
    // never pokes through the front chest wall before reaching the armhole.
    const rootRadiusScale = lerp(0.76, 1.0, smoothstep(0, 0.28, t));
    const rootDepthFlatten = lerp(0.68, 1.0, smoothstep(0, 0.28, t));
    const radius = lerp(spec.sleeveRadius, spec.cuffRadius, smoothstep(0.15, 1, t)) * rootRadiusScale;

    for (let col = 0; col < cols; col += 1) {
      const u = col / SLEEVE_RADIAL_SEGMENTS;
      const theta = u * Math.PI * 2;
      const y = socketY + radius * Math.cos(theta);
      // Flip Z sign on left side so (+theta) x (+t) remains outward CCW
      const z = radius * rootDepthFlatten * Math.sin(theta) * signX;

      const idx = row * cols + col;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = t;

      // Pin inner root (t <= 0.18) mostly to Chest so armhole never separates,
      // then smoothly blend through Shoulder -> UpperArm -> Forearm.
      const wChest = (1 - smoothstep(0.04, 0.42, t)) * 0.92;
      const shoulderBell = smoothstep(0.05, 0.25, t) * (1 - smoothstep(0.28, 0.56, t));
      const wShoulder = shoulderBell * 0.55;
      const forearmBlend =
        spec.sleeveLength > ELBOW_OFFSET_CANONICAL
          ? smoothstep(
              ELBOW_OFFSET_CANONICAL - 0.2,
              ELBOW_OFFSET_CANONICAL + 0.2,
              distFromOuterSocket,
            )
          : 0;

      const armPool = Math.max(0, 1 - wChest - wShoulder);
      const wUpperArm = armPool * (1 - forearmBlend);
      const wForearm = armPool * forearmBlend;

      writeNormalizedSkin4(
        skinIndices,
        skinWeights,
        idx,
        GARMENT_BONE_INDEX.Chest,
        wChest,
        shoulderIdx,
        wShoulder,
        upperArmIdx,
        wUpperArm,
        forearmIdx,
        wForearm,
      );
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

  return {
    positions,
    normals: computeNormalsFromIndexedPart(positions, indices),
    uvs,
    skinIndices,
    skinWeights,
    indices,
  };
}

function mergeRiggedParts(
  fabricParts: ReadonlyArray<GeometryPartData>,
  trimParts: ReadonlyArray<GeometryPartData>,
): THREE.BufferGeometry {
  const allParts = [...fabricParts, ...trimParts];
  let totalVertices = 0;
  for (const part of allParts) {
    totalVertices += part.positions.length / 3;
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);
  const skinIndices = new Uint16Array(totalVertices * 4);
  const skinWeights = new Float32Array(totalVertices * 4);
  const indices: number[] = [];

  let vertexOffset = 0;
  let fabricIndexCount = 0;
  let trimIndexCount = 0;

  for (let p = 0; p < allParts.length; p += 1) {
    const part = allParts[p];
    const vertCount = part.positions.length / 3;

    positions.set(part.positions, vertexOffset * 3);
    normals.set(part.normals, vertexOffset * 3);
    uvs.set(part.uvs, vertexOffset * 2);
    skinIndices.set(part.skinIndices, vertexOffset * 4);
    skinWeights.set(part.skinWeights, vertexOffset * 4);

    for (let i = 0; i < part.indices.length; i += 1) {
      indices.push(part.indices[i] + vertexOffset);
    }

    if (p < fabricParts.length) {
      fabricIndexCount += part.indices.length;
    } else {
      trimIndexCount += part.indices.length;
    }

    vertexOffset += vertCount;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  geometry.setIndex(indices);
  geometry.addGroup(0, fabricIndexCount, 0);
  geometry.addGroup(fabricIndexCount, trimIndexCount, 1);
  return geometry;
}

export function createGarmentSkeleton(spec: GarmentTemplateSpec): {
  skeleton: THREE.Skeleton;
  bones: GarmentBoneMap;
} {
  const Root = new THREE.Bone();
  Root.name = 'Root';

  const Spine = new THREE.Bone();
  Spine.name = 'Spine';
  const spineWorldY = -spec.torsoLength * 0.15;
  Spine.position.set(0, spineWorldY, 0);
  Root.add(Spine);

  const Chest = new THREE.Bone();
  Chest.name = 'Chest';
  const chestWorldY = spec.torsoLength * spec.shoulderAnchorYRatio;
  Chest.position.set(0, chestWorldY - spineWorldY, 0);
  Spine.add(Chest);

  const Neck = new THREE.Bone();
  Neck.name = 'Neck';
  Neck.position.set(0, spec.torsoLength * 0.5 - chestWorldY, 0);
  Chest.add(Neck);

  const socketX = spec.torsoWidth * 0.43;
  const socketLocalY = -spec.sleeveRadius * 0.38;

  const LeftShoulder = new THREE.Bone();
  LeftShoulder.name = 'LeftShoulder';
  LeftShoulder.position.set(-socketX, socketLocalY, 0);
  Chest.add(LeftShoulder);

  const LeftUpperArm = new THREE.Bone();
  LeftUpperArm.name = 'LeftUpperArm';
  LeftUpperArm.position.set(0, 0, 0);
  LeftShoulder.add(LeftUpperArm);

  const LeftForearm = new THREE.Bone();
  LeftForearm.name = 'LeftForearm';
  LeftForearm.position.set(-ELBOW_OFFSET_CANONICAL, 0, 0);
  LeftUpperArm.add(LeftForearm);

  const RightShoulder = new THREE.Bone();
  RightShoulder.name = 'RightShoulder';
  RightShoulder.position.set(socketX, socketLocalY, 0);
  Chest.add(RightShoulder);

  const RightUpperArm = new THREE.Bone();
  RightUpperArm.name = 'RightUpperArm';
  RightUpperArm.position.set(0, 0, 0);
  RightShoulder.add(RightUpperArm);

  const RightForearm = new THREE.Bone();
  RightForearm.name = 'RightForearm';
  RightForearm.position.set(ELBOW_OFFSET_CANONICAL, 0, 0);
  RightUpperArm.add(RightForearm);

  const orderedBones: THREE.Bone[] = [
    Root,
    Spine,
    Chest,
    Neck,
    LeftShoulder,
    LeftUpperArm,
    LeftForearm,
    RightShoulder,
    RightUpperArm,
    RightForearm,
  ];

  return {
    skeleton: new THREE.Skeleton(orderedBones),
    bones: {
      Root,
      Spine,
      Chest,
      Neck,
      LeftShoulder,
      LeftUpperArm,
      LeftForearm,
      RightShoulder,
      RightUpperArm,
      RightForearm,
    },
  };
}

/**
 * Generates a torso Geometry standalone (used for normal-orientation unit verification).
 */
export function buildTorsoGeometry(spec: GarmentTemplateSpec): THREE.BufferGeometry {
  const part = buildTorsoPartData(spec);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(part.normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(part.uvs, 2));
  geometry.setIndex(part.indices);
  return geometry;
}

/**
 * Generates a rigged 10-bone procedural T-shirt SkinnedMesh for Phase 3 deformation.
 */
export function buildProceduralGarment(templateId: GarmentTemplateId): ProceduralGarmentResult {
  const spec = getGarmentTemplate(templateId);
  const group = new THREE.Group();
  group.name = `ProceduralGarment_${spec.id}`;

  const fabricTexture = createGarmentTexture(spec);
  const fabricNormalMap = createFabricNormalMap();
  const baseSheenColor = new THREE.Color(spec.baseColor).lerp(new THREE.Color('#ffffff'), 0.55);
  const fabricMaterial = new THREE.MeshPhysicalMaterial({
    map: fabricTexture,
    normalMap: fabricNormalMap,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughness: spec.roughness,
    metalness: spec.metalness,
    sheen: 0.58,
    sheenRoughness: 0.72,
    sheenColor: baseSheenColor,
    side: THREE.DoubleSide,
  });
  fabricMaterial.userData.defaultMap = fabricTexture;
  fabricMaterial.userData.defaultSheenColor = baseSheenColor.clone();

  const trimMaterial = new THREE.MeshPhysicalMaterial({
    color: spec.trimColor,
    roughness: Math.min(0.95, spec.roughness + 0.05),
    metalness: spec.metalness,
    sheen: 0.45,
    sheenRoughness: 0.78,
    sheenColor: new THREE.Color(spec.trimColor).lerp(new THREE.Color('#ffffff'), 0.5),
    side: THREE.DoubleSide,
  });
  trimMaterial.userData.defaultTrimColor = spec.trimColor;

  const torsoPart = buildTorsoPartData(spec);
  const leftSleevePart = buildSleevePartData(spec, 'left');
  const rightSleevePart = buildSleevePartData(spec, 'right');
  const collarPart = buildCollarPartData(spec);

  const geometry = mergeRiggedParts([torsoPart, leftSleevePart, rightSleevePart], [collarPart]);
  const skinnedMesh = new THREE.SkinnedMesh(geometry, [fabricMaterial, trimMaterial]);
  skinnedMesh.name = `SkinnedGarmentMesh_${spec.id}`;
  skinnedMesh.frustumCulled = false;
  skinnedMesh.renderOrder = 1;

  const { skeleton, bones } = createGarmentSkeleton(spec);
  skinnedMesh.add(bones.Root);
  skinnedMesh.updateMatrixWorld(true);
  skinnedMesh.bind(skeleton);

  // Set default resting sleeve hang angles
  bones.LeftShoulder.rotation.z = spec.sleeveAngleRad * 0.25;
  bones.LeftUpperArm.rotation.z = spec.sleeveAngleRad * 0.75;
  bones.RightShoulder.rotation.z = -spec.sleeveAngleRad * 0.25;
  bones.RightUpperArm.rotation.z = -spec.sleeveAngleRad * 0.75;

  group.add(skinnedMesh);

  return {
    group,
    spec,
    skinnedMesh,
    skeleton,
    bones,
    elbowOffsetCanonical: ELBOW_OFFSET_CANONICAL,
  };
}

export function applyGarmentMaterialTexture(
  group: THREE.Group,
  customTexture: THREE.Texture | null,
  trimColorHex?: string | null,
): void {
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) {
      return;
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const fabricMat = mats[0];
    if (fabricMat instanceof THREE.MeshStandardMaterial) {
      const defaultMap = fabricMat.userData.defaultMap as THREE.Texture | undefined;
      fabricMat.map = customTexture ?? defaultMap ?? null;
      if (fabricMat instanceof THREE.MeshPhysicalMaterial) {
        const defaultSheen = fabricMat.userData.defaultSheenColor as THREE.Color | undefined;
        if (customTexture && trimColorHex) {
          fabricMat.sheenColor.set(trimColorHex).lerp(new THREE.Color('#ffffff'), 0.55);
        } else if (defaultSheen) {
          fabricMat.sheenColor.copy(defaultSheen);
        }
      }
      fabricMat.needsUpdate = true;
    }
    const trimMat = mats[1];
    if (trimMat instanceof THREE.MeshStandardMaterial) {
      const defaultHex = trimMat.userData.defaultTrimColor as string | undefined;
      const targetColor = customTexture && trimColorHex ? trimColorHex : defaultHex;
      if (targetColor) {
        trimMat.color.set(targetColor);
      }
    }
  });
}

export function setGarmentWireframe(group: THREE.Group, wireframe: boolean): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat instanceof THREE.MeshStandardMaterial) {
          mat.wireframe = wireframe;
        }
      }
    }
  });
}

export function disposeGarmentGroup(group: THREE.Group): void {
  const disposedGeometries = new Set<THREE.BufferGeometry>();
  const disposedMaterials = new Set<THREE.Material>();
  const disposedTextures = new Set<THREE.Texture>();

  group.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh) {
      obj.skeleton.dispose();
    }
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
        if (mat instanceof THREE.MeshStandardMaterial) {
          const defaultMap = mat.userData.defaultMap as THREE.Texture | undefined;
          if (defaultMap && !disposedTextures.has(defaultMap)) {
            disposedTextures.add(defaultMap);
            defaultMap.dispose();
          }
          if (mat.map && !disposedTextures.has(mat.map)) {
            // Only dispose procedural/garment-owned map; external merchant textures are disposed by renderer cache
            if (mat.map === defaultMap) {
              disposedTextures.add(mat.map);
              mat.map.dispose();
            }
          }
          if (mat.normalMap && !disposedTextures.has(mat.normalMap)) {
            disposedTextures.add(mat.normalMap);
            mat.normalMap.dispose();
          }
        }
        mat.dispose();
      }
    }
  });
}
