import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  GARMENT_BONE_NAMES,
  applyGarmentMaterialTexture,
  buildProceduralGarment,
  buildTorsoGeometry,
  disposeGarmentGroup,
  evaluateTorsoProfile,
  setGarmentWireframe,
} from '../garmentBuilder';
import { GARMENT_TEMPLATE_LIST, getGarmentTemplate } from '../garmentTemplates';

describe('garmentTemplates & garmentBuilder (Phase 3 SkinnedMesh)', () => {
  it('generates a valid 10-bone SkinnedMesh with normalized skinning weights for all templates', () => {
    for (const template of GARMENT_TEMPLATE_LIST) {
      const built = buildProceduralGarment(template.id);
      expect(built.skinnedMesh).toBeInstanceOf(THREE.SkinnedMesh);
      expect(built.skeleton.bones.map((b) => b.name)).toEqual([...GARMENT_BONE_NAMES]);

      const pos = built.skinnedMesh.geometry.getAttribute('position');
      const norm = built.skinnedMesh.geometry.getAttribute('normal');
      const uv = built.skinnedMesh.geometry.getAttribute('uv');
      const skinIdx = built.skinnedMesh.geometry.getAttribute('skinIndex');
      const skinWt = built.skinnedMesh.geometry.getAttribute('skinWeight');

      expect(pos.count).toBeGreaterThan(0);
      expect(norm.count).toBe(pos.count);
      expect(uv.count).toBe(pos.count);
      expect(skinIdx.count).toBe(pos.count);
      expect(skinWt.count).toBe(pos.count);

      for (let i = 0; i < pos.count; i += 1) {
        expect(Number.isFinite(pos.getX(i))).toBe(true);
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(pos.getZ(i))).toBe(true);
        expect(Number.isFinite(norm.getX(i))).toBe(true);
        expect(Number.isFinite(norm.getY(i))).toBe(true);
        expect(Number.isFinite(norm.getZ(i))).toBe(true);
        expect(uv.getX(i)).toBeGreaterThanOrEqual(0);
        expect(uv.getX(i)).toBeLessThanOrEqual(1);

        const weightSum =
          skinWt.getX(i) + skinWt.getY(i) + skinWt.getZ(i) + skinWt.getW(i);
        expect(weightSum).toBeCloseTo(1, 4);

        for (const bIdx of [
          skinIdx.getX(i),
          skinIdx.getY(i),
          skinIdx.getZ(i),
          skinIdx.getW(i),
        ]) {
          expect(bIdx).toBeGreaterThanOrEqual(0);
          expect(bIdx).toBeLessThan(GARMENT_BONE_NAMES.length);
        }
      }

      disposeGarmentGroup(built.group);
    }
  });

  it('produces outward-facing torso normals (CCW winding)', () => {
    const spec = getGarmentTemplate('crewneck');
    const torso = buildTorsoGeometry(spec);
    const pos = torso.getAttribute('position');
    const norm = torso.getAttribute('normal');

    let outwardHits = 0;
    let checked = 0;
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const radialLen = Math.hypot(x, z);
      if (radialLen < 0.05) continue;

      const dot = x * norm.getX(i) + z * norm.getZ(i);
      checked += 1;
      if (dot > 0) outwardHits += 1;
    }

    expect(checked).toBeGreaterThan(0);
    expect(outwardHits).toBe(checked);
    torso.dispose();
  });

  it('differentiates crewneck, oversized, and longsleeve dimensions', () => {
    const crew = getGarmentTemplate('crewneck');
    const over = getGarmentTemplate('oversized');
    const long = getGarmentTemplate('longsleeve');

    expect(over.torsoWidth).toBeGreaterThan(crew.torsoWidth);
    expect(long.sleeveLength).toBeGreaterThan(crew.sleeveLength * 2);

    const hem = evaluateTorsoProfile(crew, 0);
    const chest = evaluateTorsoProfile(crew, 0.78);
    expect(chest.rx).toBeGreaterThan(hem.rx);
  });

  it('rests both left and right forearm bones below their shoulder sockets', () => {
    const built = buildProceduralGarment('longsleeve');
    built.group.updateMatrixWorld(true);

    const leftShoulderPos = new THREE.Vector3();
    const leftForearmPos = new THREE.Vector3();
    const rightShoulderPos = new THREE.Vector3();
    const rightForearmPos = new THREE.Vector3();

    built.bones.LeftShoulder.getWorldPosition(leftShoulderPos);
    built.bones.LeftForearm.getWorldPosition(leftForearmPos);
    built.bones.RightShoulder.getWorldPosition(rightShoulderPos);
    built.bones.RightForearm.getWorldPosition(rightForearmPos);

    expect(leftForearmPos.x).toBeLessThan(leftShoulderPos.x);
    expect(leftForearmPos.y).toBeLessThan(leftShoulderPos.y);
    expect(rightForearmPos.x).toBeGreaterThan(rightShoulderPos.x);
    expect(rightForearmPos.y).toBeLessThan(rightShoulderPos.y);

    disposeGarmentGroup(built.group);
  });

  it('toggles wireframe and disposes skeleton, geometry, materials, and texture cleanly', () => {
    const built = buildProceduralGarment('oversized');
    setGarmentWireframe(built.group, true);

    const mats = built.skinnedMesh.material as THREE.MeshStandardMaterial[];
    expect(mats[0].wireframe).toBe(true);
    expect(mats[1].wireframe).toBe(true);

    const skeletonSpy = vi.spyOn(built.skeleton, 'dispose');
    const geomSpy = vi.spyOn(built.skinnedMesh.geometry, 'dispose');
    const mat0Spy = vi.spyOn(mats[0], 'dispose');
    const mat1Spy = vi.spyOn(mats[1], 'dispose');
    const texSpy = mats[0].map ? vi.spyOn(mats[0].map, 'dispose') : null;

    disposeGarmentGroup(built.group);

    expect(skeletonSpy).toHaveBeenCalledTimes(1);
    expect(geomSpy).toHaveBeenCalledTimes(1);
    expect(mat0Spy).toHaveBeenCalledTimes(1);
    expect(mat1Spy).toHaveBeenCalledTimes(1);
    expect(texSpy).toHaveBeenCalledTimes(1);
  });

  it('swaps custom merchant textures and trim color without rebuilding geometry', () => {
    const built = buildProceduralGarment('crewneck');
    const mats = built.skinnedMesh.material as THREE.MeshStandardMaterial[];
    const originalGeom = built.skinnedMesh.geometry;
    const defaultMap = mats[0].map;

    const customTex = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    applyGarmentMaterialTexture(built.group, customTex, '#dc2626');

    expect(built.skinnedMesh.geometry).toBe(originalGeom);
    expect(mats[0].map).toBe(customTex);
    expect(mats[1].color.getHexString()).toBe('dc2626');

    applyGarmentMaterialTexture(built.group, null);
    expect(mats[0].map).toBe(defaultMap);

    customTex.dispose();
    disposeGarmentGroup(built.group);
  });
});
