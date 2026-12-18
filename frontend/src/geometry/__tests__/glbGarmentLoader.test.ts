import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GARMENT_BONE_INDEX, GARMENT_BONE_NAMES } from '../garmentBuilder';
import { getGarmentTemplate } from '../garmentTemplates';
import { autoSkinStaticMeshes, normalizeClothMaterials } from '../glbGarmentLoader';

describe('glbGarmentLoader (Option A static .glb auto-skinning)', () => {
  it('converts static A-pose shirt meshes into a 10-bone SkinnedMesh with normalized weights', () => {
    const spec = getGarmentTemplate('crewneck');
    const group = new THREE.Group();
    const modelRoot = new THREE.Group();

    // Build synthetic static shirt vertices: torso center, torso bottom, left A-pose sleeve, right A-pose sleeve
    const positions = new Float32Array([
      0.0, 0.25, 0.1,     // 0: chest center
      0.0, -0.5, 0.1,     // 1: bottom hem
      -0.82, 0.20, 0.0,   // 2: left sleeve cuff (A-pose downward)
      0.82, 0.20, 0.0,    // 3: right sleeve cuff (A-pose downward)
    ]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const staticMesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ metalness: 0.77, roughness: 0.9 }),
    );
    normalizeClothMaterials(staticMesh);
    modelRoot.add(staticMesh);
    group.add(modelRoot);

    const { bones, skeleton, skinnedMesh } = autoSkinStaticMeshes(group, modelRoot, spec);

    expect(skinnedMesh).toBeInstanceOf(THREE.SkinnedMesh);
    expect(skeleton.bones.map((b) => b.name)).toEqual([...GARMENT_BONE_NAMES]);

    // A-pose rest sleeve rotation should be captured positively on Left arm and negatively on Right arm
    expect(bones.LeftShoulder.rotation.z + bones.LeftUpperArm.rotation.z).toBeGreaterThan(0.2);
    expect(bones.RightShoulder.rotation.z + bones.RightUpperArm.rotation.z).toBeLessThan(-0.2);

    // Every vertex must have normalized skin weights summing to 1.0
    const skinIdx = skinnedMesh.geometry.getAttribute('skinIndex');
    const skinWt = skinnedMesh.geometry.getAttribute('skinWeight');
    for (let i = 0; i < 4; i += 1) {
      const sum = skinWt.getX(i) + skinWt.getY(i) + skinWt.getZ(i) + skinWt.getW(i);
      expect(sum).toBeCloseTo(1.0, 4);
    }

    // Chest center vertex (0) must belong to Chest/Spine, never arm bones
    expect(skinIdx.getX(0)).toBe(GARMENT_BONE_INDEX.Chest);
    expect(skinWt.getX(0) + skinWt.getY(0)).toBeCloseTo(1.0, 4);

    // Left sleeve cuff vertex (2) must follow LeftUpperArm
    expect(skinIdx.getX(2)).toBe(GARMENT_BONE_INDEX.LeftUpperArm);
    expect(skinWt.getX(2)).toBeGreaterThan(0.8);

    // Right sleeve cuff vertex (3) must follow RightUpperArm
    expect(skinIdx.getX(3)).toBe(GARMENT_BONE_INDEX.RightUpperArm);
    expect(skinWt.getX(3)).toBeGreaterThan(0.8);

    // Cloth material metalness without envMap must be clamped for matte fabric shading
    const mat = skinnedMesh.material as THREE.MeshStandardMaterial;
    expect(mat.metalness).toBeLessThanOrEqual(0.05);
    expect(mat.roughness).toBeGreaterThanOrEqual(0.78);
  });
});

