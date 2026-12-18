import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { getGarmentTemplate } from '../../geometry/garmentTemplates';
import { createMappedLandmarkBuffer } from '../../tracking/landmarkMapper';
import { TRACKED_LANDMARK_INDICES } from '../../vision/config';
import { computeGarmentPlacement, createGarmentPlacementResult } from '../garmentPlacement';
import {
  OCCLUDER_HYSTERESIS_FRAMES,
  OcclusionManager,
  createHysteresisState,
  stepHysteresisGuard,
} from '../occlusionManager';

function setPoint(
  buf: ReturnType<typeof createMappedLandmarkBuffer>,
  index: number,
  x: number,
  y: number,
  visibility = 0.95,
) {
  buf[index] = {
    index,
    x,
    y,
    z: 0,
    ndcX: 0,
    ndcY: 0,
    mirroredX: 0,
    visibility,
    isValid: visibility >= 0.5,
  };
}

describe('stepHysteresisGuard', () => {
  it('requires 3 consecutive closer frames to activate and 3 behind frames to deactivate', () => {
    const state = createHysteresisState();

    expect(stepHysteresisGuard(state, true)).toBe(false);
    expect(stepHysteresisGuard(state, true)).toBe(false);
    // 1 behind frame resets closer streak
    expect(stepHysteresisGuard(state, false)).toBe(false);
    expect(stepHysteresisGuard(state, true)).toBe(false);
    expect(stepHysteresisGuard(state, true)).toBe(false);
    expect(stepHysteresisGuard(state, true)).toBe(true);

    // Must remain behind for 3 consecutive frames to deactivate
    expect(stepHysteresisGuard(state, false)).toBe(true);
    expect(stepHysteresisGuard(state, false)).toBe(true);
    expect(stepHysteresisGuard(state, false)).toBe(false);
  });
});

describe('OcclusionManager', () => {
  it('creates depth-only proxy meshes at renderOrder 0 and activates forearm occluder after 3 closer frames', () => {
    const manager = new OcclusionManager();
    const spec = getGarmentTemplate('crewneck');
    const landmarks = createMappedLandmarkBuffer(33);
    const placement = createGarmentPlacementResult();

    setPoint(landmarks, TRACKED_LANDMARK_INDICES.NOSE, 0, 0.75);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_SHOULDER, -0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER, 0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_ELBOW, -0.65, -0.1);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_WRIST, -0.1, 0.1);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_ELBOW, 0.65, -0.1);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_WRIST, 0.8, -0.35);

    const worldLandmarks = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }));
    worldLandmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER] = { x: 0.2, y: -0.2, z: 0 };
    worldLandmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER] = { x: -0.2, y: -0.2, z: 0 };
    // Left forearm brought forward in front of chest (-Z in MediaPipe)
    worldLandmarks[TRACKED_LANDMARK_INDICES.LEFT_ELBOW] = { x: 0.22, y: 0.05, z: -0.18 };
    worldLandmarks[TRACKED_LANDMARK_INDICES.LEFT_WRIST] = { x: 0.05, y: 0.0, z: -0.3 };
    // Right forearm kept slightly behind chest (+Z)
    worldLandmarks[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW] = { x: -0.22, y: 0.05, z: 0.12 };
    worldLandmarks[TRACKED_LANDMARK_INDICES.RIGHT_WRIST] = { x: -0.28, y: 0.2, z: 0.15 };

    computeGarmentPlacement(landmarks, spec, placement);

    for (let f = 0; f < OCCLUDER_HYSTERESIS_FRAMES - 1; f += 1) {
      manager.update(landmarks, worldLandmarks, placement, spec);
      expect(manager.getMetrics().leftForearmActive).toBe(false);
    }

    manager.update(landmarks, worldLandmarks, placement, spec);
    const metrics = manager.getMetrics();
    expect(metrics.calibratedDepthValid).toBe(true);
    expect(metrics.neckActive).toBe(true);
    expect(metrics.headActive).toBe(true);
    expect(metrics.leftForearmActive).toBe(true);
    expect(metrics.rightForearmActive).toBe(false);

    // Verify depth-write / no-color-write default material and wireframe toggle
    const neckMesh = manager.group.getObjectByName('NeckOccluder') as THREE.Mesh;
    expect(neckMesh.renderOrder).toBe(0);
    expect((neckMesh.material as THREE.MeshBasicMaterial).colorWrite).toBe(false);
    expect((neckMesh.material as THREE.MeshBasicMaterial).depthWrite).toBe(true);

    manager.setVisualizeWireframes(true);
    expect((neckMesh.material as THREE.MeshBasicMaterial).wireframe).toBe(true);
    expect((neckMesh.material as THREE.MeshBasicMaterial).colorWrite).toBe(true);

    manager.dispose();
  });

  it('disposes all shared proxy geometries and materials cleanly', () => {
    const manager = new OcclusionManager();
    const capsuleSpy = vi.spyOn(THREE.CapsuleGeometry.prototype, 'dispose');
    const sphereSpy = vi.spyOn(THREE.SphereGeometry.prototype, 'dispose');
    const matSpy = vi.spyOn(THREE.MeshBasicMaterial.prototype, 'dispose');

    manager.dispose();

    expect(capsuleSpy).toHaveBeenCalledTimes(1);
    expect(sphereSpy).toHaveBeenCalledTimes(1);
    expect(matSpy).toHaveBeenCalledTimes(3);
  });
});

