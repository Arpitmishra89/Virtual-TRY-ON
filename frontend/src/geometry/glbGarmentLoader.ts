import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GarmentTemplateId } from '../types/ar';
import {
  createGarmentSkeleton,
  GARMENT_BONE_INDEX,
  GARMENT_BONE_NAMES,
  type GarmentBoneMap,
  type ProceduralGarmentResult,
} from './garmentBuilder';
import { getGarmentTemplate, type GarmentTemplateSpec } from './garmentTemplates';
import { createFabricNormalMap } from './garmentTexture';

const DRACO_DECODER_PATH = 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/';
const GLB_MAGIC_LE = 0x46546c67; // "glTF" in little-endian

let sharedLoader: GLTFLoader | null = null;
let sharedDracoLoader: DRACOLoader | null = null;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function getLoader(): GLTFLoader {
  if (!sharedLoader) {
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath(DRACO_DECODER_PATH);
    sharedLoader = new GLTFLoader();
    sharedLoader.setDRACOLoader(sharedDracoLoader);
  }
  return sharedLoader;
}

/**
 * Measures the resting downward sleeve angle (in radians from horizontal T-pose)
 * of an un-rigged static shirt mesh so the bound skeleton matches its A-pose rest shape.
 */
function measureStaticSleeveRestAngle(
  staticMeshes: ReadonlyArray<THREE.Mesh>,
  spec: GarmentTemplateSpec,
  socketX: number,
  socketY: number,
): number {
  const vertex = new THREE.Vector3();
  const minSleeveAbsX = spec.torsoWidth * 0.54;
  const minSleeveY = -spec.torsoLength * 0.05;

  let maxAbsX = 0;
  for (const mesh of staticMeshes) {
    const pos = mesh.geometry?.attributes?.position;
    if (!pos) continue;
    const step = Math.max(1, Math.floor(pos.count / 12000));
    for (let i = 0; i < pos.count; i += step) {
      vertex.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      const absX = Math.abs(vertex.x);
      if (absX > minSleeveAbsX && vertex.y > minSleeveY && absX > maxAbsX) {
        maxAbsX = absX;
      }
    }
  }

  if (maxAbsX <= minSleeveAbsX) {
    return spec.sleeveAngleRad;
  }

  const tipThresholdX = maxAbsX * 0.85;
  let sumAbsX = 0;
  let sumY = 0;
  let count = 0;

  for (const mesh of staticMeshes) {
    const pos = mesh.geometry?.attributes?.position;
    if (!pos) continue;
    const step = Math.max(1, Math.floor(pos.count / 12000));
    for (let i = 0; i < pos.count; i += step) {
      vertex.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      const absX = Math.abs(vertex.x);
      if (absX >= tipThresholdX && vertex.y > minSleeveY) {
        sumAbsX += absX;
        sumY += vertex.y;
        count += 1;
      }
    }
  }

  if (count === 0) {
    return spec.sleeveAngleRad;
  }

  const avgTipAbsX = sumAbsX / count;
  const avgTipY = sumY / count;
  const dx = Math.max(0.08, avgTipAbsX - socketX);
  const dy = avgTipY - socketY;
  return clamp(Math.atan2(-dy, dx), 0, 1.35);
}

/**
 * Automatically converts static un-rigged .glb shirt meshes (e.g. Sculpted/Marvelous Designer scans)
 * into SkinnedMeshes bound to the standard 10-bone garment rig so shoulders & sleeves track arm motion.
 */
export function autoSkinStaticMeshes(
  group: THREE.Group,
  modelRoot: THREE.Object3D,
  spec: GarmentTemplateSpec,
): {
  bones: GarmentBoneMap;
  skeleton: THREE.Skeleton;
  skinnedMesh: THREE.SkinnedMesh;
} {
  const staticMeshes: THREE.Mesh[] = [];
  modelRoot.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !(obj instanceof THREE.SkinnedMesh)) {
      staticMeshes.push(obj);
    }
  });

  const { skeleton, bones } = createGarmentSkeleton(spec);
  if (staticMeshes.length === 0) {
    const emptySkinned = new THREE.SkinnedMesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial(),
    );
    emptySkinned.visible = false;
    group.add(emptySkinned);
    return { bones, skeleton, skinnedMesh: emptySkinned };
  }

  group.updateMatrixWorld(true);

  const socketX = spec.torsoWidth * 0.43;
  const socketY = spec.torsoLength * spec.shoulderAnchorYRatio - spec.sleeveRadius * 0.38;
  const restArmAngle = measureStaticSleeveRestAngle(staticMeshes, spec, socketX, socketY);

  // Pose skeleton to match the .glb resting sleeve orientation before bind() captures boneInverses
  bones.LeftShoulder.rotation.z = restArmAngle * 0.25;
  bones.LeftUpperArm.rotation.z = restArmAngle * 0.75;
  bones.RightShoulder.rotation.z = -restArmAngle * 0.25;
  bones.RightUpperArm.rotation.z = -restArmAngle * 0.75;

  group.add(bones.Root);
  group.updateMatrixWorld(true);

  const vertex = new THREE.Vector3();
  const spineIdx = GARMENT_BONE_INDEX.Spine;
  const chestIdx = GARMENT_BONE_INDEX.Chest;
  let primarySkinnedMesh: THREE.SkinnedMesh | null = null;

  for (const mesh of staticMeshes) {
    const geometry = mesh.geometry;
    const pos = geometry?.attributes?.position;
    if (!pos) {
      continue;
    }

    const vertCount = pos.count;
    const skinIndices = new Uint16Array(vertCount * 4);
    const skinWeights = new Float32Array(vertCount * 4);

    for (let i = 0; i < vertCount; i += 1) {
      vertex.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);

      const absX = Math.abs(vertex.x);
      const isLeft = vertex.x < 0;
      const shoulderIdx = isLeft ? GARMENT_BONE_INDEX.LeftShoulder : GARMENT_BONE_INDEX.RightShoulder;
      const upperIdx = isLeft ? GARMENT_BONE_INDEX.LeftUpperArm : GARMENT_BONE_INDEX.RightUpperArm;
      const forearmIdx = isLeft ? GARMENT_BONE_INDEX.LeftForearm : GARMENT_BONE_INDEX.RightForearm;

      const armWeightX = smoothstep(spec.torsoWidth * 0.38, spec.torsoWidth * 0.55, absX);
      const armWeightY = smoothstep(-spec.torsoLength * 0.02, spec.torsoLength * 0.1, vertex.y);
      const totalArmW = armWeightX * armWeightY;

      const torsoTotal = 1 - totalArmW;
      const chestFrac = smoothstep(-spec.torsoLength * 0.35, spec.torsoLength * 0.1, vertex.y);
      const wChest = torsoTotal * chestFrac;
      const wSpine = torsoTotal * (1 - chestFrac);

      const shoulderCapFrac = 0.42 * (1 - armWeightX);
      const armCoreW = totalArmW * (1 - shoulderCapFrac);
      const sleeveReach = Math.hypot(Math.max(0, absX - socketX), vertex.y - socketY);
      const forearmFrac = smoothstep(0.52, 0.68, sleeveReach);

      const wShoulder = totalArmW * shoulderCapFrac;
      const wUpperArm = armCoreW * (1 - forearmFrac);
      const wForearm = armCoreW * forearmFrac;

      const base = i * 4;
      if (totalArmW <= 1e-4) {
        skinIndices[base] = chestIdx;
        skinIndices[base + 1] = spineIdx;
        skinWeights[base] = chestFrac;
        skinWeights[base + 1] = 1 - chestFrac;
      } else if (wForearm > 1e-4) {
        skinIndices[base] = upperIdx;
        skinIndices[base + 1] = forearmIdx;
        skinIndices[base + 2] = shoulderIdx;
        skinIndices[base + 3] = chestIdx;
        const sum = wUpperArm + wForearm + wShoulder + wChest;
        skinWeights[base] = wUpperArm / sum;
        skinWeights[base + 1] = wForearm / sum;
        skinWeights[base + 2] = wShoulder / sum;
        skinWeights[base + 3] = wChest / sum;
      } else {
        skinIndices[base] = upperIdx;
        skinIndices[base + 1] = shoulderIdx;
        skinIndices[base + 2] = chestIdx;
        skinIndices[base + 3] = spineIdx;
        const sum = wUpperArm + wShoulder + wChest + wSpine;
        skinWeights[base] = wUpperArm / sum;
        skinWeights[base + 1] = wShoulder / sum;
        skinWeights[base + 2] = wChest / sum;
        skinWeights[base + 3] = wSpine / sum;
      }
    }

    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

    const skinned = new THREE.SkinnedMesh(geometry, mesh.material);
    skinned.name = mesh.name;
    skinned.position.copy(mesh.position);
    skinned.quaternion.copy(mesh.quaternion);
    skinned.scale.copy(mesh.scale);
    skinned.frustumCulled = false;
    skinned.renderOrder = 1;

    const parent = mesh.parent ?? modelRoot;
    parent.add(skinned);
    parent.remove(mesh);
    skinned.updateMatrixWorld(true);
    skinned.bind(skeleton);

    if (!primarySkinnedMesh) {
      primarySkinnedMesh = skinned;
    }
  }

  return {
    bones,
    skeleton,
    skinnedMesh:
      primarySkinnedMesh ??
      new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial()),
  };
}

function resolveBoneMap(
  group: THREE.Group,
  rootObj: THREE.Object3D,
  spec: GarmentTemplateSpec,
): {
  bones: GarmentBoneMap;
  skeleton: THREE.Skeleton;
  skinnedMesh: THREE.SkinnedMesh;
} {
  const foundBones = new Map<string, THREE.Bone>();
  let firstSkinnedMesh: THREE.SkinnedMesh | null = null;

  rootObj.traverse((obj) => {
    if (obj instanceof THREE.Bone && !foundBones.has(obj.name)) {
      foundBones.set(obj.name, obj);
    }
    if (obj instanceof THREE.SkinnedMesh && !firstSkinnedMesh) {
      firstSkinnedMesh = obj;
    }
  });

  if (firstSkinnedMesh) {
    const getOrStubBone = (name: (typeof GARMENT_BONE_NAMES)[number]): THREE.Bone => {
      const existing = foundBones.get(name);
      if (existing) {
        return existing;
      }
      const stub = new THREE.Bone();
      stub.name = name;
      return stub;
    };

    const sm = firstSkinnedMesh as THREE.SkinnedMesh;
    return {
      bones: {
        Root: getOrStubBone('Root'),
        Spine: getOrStubBone('Spine'),
        Chest: getOrStubBone('Chest'),
        Neck: getOrStubBone('Neck'),
        LeftShoulder: getOrStubBone('LeftShoulder'),
        LeftUpperArm: getOrStubBone('LeftUpperArm'),
        LeftForearm: getOrStubBone('LeftForearm'),
        RightShoulder: getOrStubBone('RightShoulder'),
        RightUpperArm: getOrStubBone('RightUpperArm'),
        RightForearm: getOrStubBone('RightForearm'),
      },
      skeleton: sm.skeleton,
      skinnedMesh: sm,
    };
  }

  return autoSkinStaticMeshes(group, rootObj, spec);
}

function getCandidateUrls(templateId: GarmentTemplateId): string[] {
  if (templateId === 'crewneck') {
    return ['/models/crewneck.glb', '/models/tshirt.glb'];
  }
  return [`/models/${templateId}.glb`];
}

function measureLowerTorsoWidth(
  modelRoot: THREE.Object3D,
  minY: number,
  heightY: number,
): number | null {
  const bandMinY = minY + heightY * 0.12;
  const bandMaxY = minY + heightY * 0.45;
  const vertex = new THREE.Vector3();
  let minX = Infinity;
  let maxX = -Infinity;

  modelRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) {
      return;
    }
    const pos = obj.geometry?.attributes?.position;
    if (!pos) {
      return;
    }
    const step = Math.max(1, Math.floor(pos.count / 12000));
    for (let i = 0; i < pos.count; i += step) {
      vertex.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      if (vertex.y >= bandMinY && vertex.y <= bandMaxY) {
        if (vertex.x < minX) minX = vertex.x;
        if (vertex.x > maxX) maxX = vertex.x;
      }
    }
  });

  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || maxX - minX <= 1e-4) {
    return null;
  }
  return maxX - minX;
}

export function normalizeClothMaterials(
  mesh: THREE.Mesh,
  upgradedCache?: Map<THREE.Material, THREE.MeshPhysicalMaterial>,
): void {
  const srcList = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const outList = srcList.map((mat) => {
    if (!(mat instanceof THREE.MeshStandardMaterial)) {
      return mat;
    }

    let physical: THREE.MeshPhysicalMaterial;
    if (mat instanceof THREE.MeshPhysicalMaterial) {
      physical = mat;
    } else if (upgradedCache?.has(mat)) {
      return upgradedCache.get(mat)!;
    } else {
      physical = new THREE.MeshPhysicalMaterial({
        name: mat.name,
        color: mat.color,
        map: mat.map,
        normalMap: mat.normalMap,
        normalScale: mat.normalScale.clone(),
        roughnessMap: mat.roughnessMap,
        metalnessMap: mat.metalnessMap,
        aoMap: mat.aoMap,
        aoMapIntensity: mat.aoMapIntensity,
        roughness: mat.roughness,
        metalness: mat.metalness,
        side: mat.side,
        transparent: mat.transparent,
        opacity: mat.opacity,
        alphaTest: mat.alphaTest,
      });
      upgradedCache?.set(mat, physical);
      mat.dispose();
    }

    if (!physical.envMap && !physical.metalnessMap) {
      if (physical.metalness > 0.15) {
        physical.metalness = 0.05;
      }
      physical.roughness = Math.max(physical.roughness, 0.78);
    }
    if (!physical.normalMap) {
      physical.normalMap = createFabricNormalMap();
      physical.normalScale = new THREE.Vector2(0.32, 0.32);
    }
    physical.sheen = Math.max(physical.sheen, 0.5);
    physical.sheenRoughness = 0.74;
    physical.sheenColor = physical.color.clone().lerp(new THREE.Color('#ffffff'), 0.5);
    physical.needsUpdate = true;
    return physical;
  });

  mesh.material = Array.isArray(mesh.material) ? outList : outList[0];
}

/**
 * Attempts to load a drop-in Draco/glTF garment from `/models/{templateId}.glb`
 * (or `/models/tshirt.glb` as a crewneck fallback).
 * Returns null quietly if no .glb file exists (e.g. Vite SPA HTML fallback) so the
 * procedural SkinnedMesh remains active without console errors.
 */
export async function tryLoadGlbGarment(
  templateId: GarmentTemplateId,
): Promise<ProceduralGarmentResult | null> {
  if (typeof fetch !== 'function') {
    return null;
  }

  let buffer: ArrayBuffer | null = null;
  for (const url of getCandidateUrls(templateId)) {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        continue;
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('text/html')) {
        continue;
      }
      const candidateBuffer = await response.arrayBuffer();
      if (candidateBuffer.byteLength < 12) {
        continue;
      }
      const magic = new DataView(candidateBuffer).getUint32(0, true);
      if (magic === GLB_MAGIC_LE) {
        buffer = candidateBuffer;
        break;
      }
    } catch {
      // Try next candidate URL
    }
  }

  if (!buffer) {
    return null;
  }

  const gltf = await getLoader().parseAsync(buffer, '/models/');
  const spec = getGarmentTemplate(templateId);
  const group = new THREE.Group();
  group.name = `GlbGarment_${templateId}`;

  const modelRoot = gltf.scene;
  modelRoot.updateMatrixWorld(true);

  // Normalize external .glb bounding box to match canonical torso dimensions and center at origin
  const box = new THREE.Box3().setFromObject(modelRoot);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  if (size.y > 1e-4) {
    const scaleY = spec.torsoLength / size.y;
    const rawTorsoWidth = measureLowerTorsoWidth(modelRoot, box.min.y, size.y);
    const scaleX = rawTorsoWidth ? spec.torsoWidth / rawTorsoWidth : scaleY;
    const maxSafeDepthScale = size.z > 1e-4 ? (spec.torsoDepth * 1.35) / size.z : scaleY;
    const scaleZ = Math.min(scaleX, maxSafeDepthScale);

    modelRoot.scale.set(
      modelRoot.scale.x * scaleX,
      modelRoot.scale.y * scaleY,
      modelRoot.scale.z * scaleZ,
    );
    modelRoot.position.set(
      modelRoot.position.x - center.x * scaleX,
      modelRoot.position.y - center.y * scaleY,
      modelRoot.position.z - center.z * scaleZ,
    );
  }

  const upgradedMaterials = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();
  modelRoot.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.frustumCulled = false;
      obj.renderOrder = 1;
      normalizeClothMaterials(obj, upgradedMaterials);
    }
  });

  group.add(modelRoot);
  const { bones, skeleton, skinnedMesh } = resolveBoneMap(group, modelRoot, spec);

  return {
    group,
    spec,
    skinnedMesh,
    skeleton,
    bones,
    elbowOffsetCanonical: 0.48,
  };
}

