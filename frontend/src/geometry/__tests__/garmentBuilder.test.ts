import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  buildProceduralGarment,
  buildTorsoGeometry,
  disposeGarmentGroup,
  evaluateTorsoProfile,
  setGarmentWireframe,
} from '../garmentBuilder';
import { GARMENT_TEMPLATE_LIST, getGarmentTemplate } from '../garmentTemplates';

describe('garmentTemplates & garmentBuilder', () => {
  it('generates valid finite positions, outward normals, and UVs for all templates', () => {
    for (const template of GARMENT_TEMPLATE_LIST) {
      const built = buildProceduralGarment(template.id);
      expect(built.group.children.length).toBe(4);

      built.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const pos = obj.geometry.getAttribute('position');
          const norm = obj.geometry.getAttribute('normal');
          const uv = obj.geometry.getAttribute('uv');

          expect(pos.count).toBeGreaterThan(0);
          expect(norm.count).toBe(pos.count);
          expect(uv.count).toBe(pos.count);

          for (let i = 0; i < pos.count; i += 1) {
            expect(Number.isFinite(pos.getX(i))).toBe(true);
            expect(Number.isFinite(pos.getY(i))).toBe(true);
            expect(Number.isFinite(pos.getZ(i))).toBe(true);
            expect(Number.isFinite(norm.getX(i))).toBe(true);
            expect(Number.isFinite(norm.getY(i))).toBe(true);
            expect(Number.isFinite(norm.getZ(i))).toBe(true);
            expect(uv.getX(i)).toBeGreaterThanOrEqual(0);
            expect(uv.getX(i)).toBeLessThanOrEqual(1);
          }
        }
      });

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

  it('angles both left and right sleeves downward relative to shoulder sockets', () => {
    const built = buildProceduralGarment('longsleeve');
    built.group.updateMatrixWorld(true);

    const tipLocal = new THREE.Vector3(built.spec.sleeveLength, 0, 0);
    const leftTipWorld = tipLocal.clone().applyMatrix4(built.leftSleeveMesh.matrixWorld);
    const rightTipWorld = tipLocal.clone().applyMatrix4(built.rightSleeveMesh.matrixWorld);

    expect(leftTipWorld.x).toBeLessThan(built.leftSleeveMesh.position.x);
    expect(leftTipWorld.y).toBeLessThan(built.leftSleeveMesh.position.y);
    expect(rightTipWorld.x).toBeGreaterThan(built.rightSleeveMesh.position.x);
    expect(rightTipWorld.y).toBeLessThan(built.rightSleeveMesh.position.y);

    disposeGarmentGroup(built.group);
  });

  it('toggles wireframe and disposes shared geometries, materials, and textures cleanly', () => {
    const built = buildProceduralGarment('oversized');
    setGarmentWireframe(built.group, true);

    const torsoMat = built.torsoMesh.material as THREE.MeshStandardMaterial;
    expect(torsoMat.wireframe).toBe(true);

    const geomSpy = vi.spyOn(built.torsoMesh.geometry, 'dispose');
    const matSpy = vi.spyOn(torsoMat, 'dispose');
    const texSpy = torsoMat.map ? vi.spyOn(torsoMat.map, 'dispose') : null;

    disposeGarmentGroup(built.group);

    expect(geomSpy).toHaveBeenCalledTimes(1);
    expect(matSpy).toHaveBeenCalledTimes(1);
    expect(texSpy).toHaveBeenCalledTimes(1);
  });
});
