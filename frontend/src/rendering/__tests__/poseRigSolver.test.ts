import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildProceduralGarment, disposeGarmentGroup } from '../../geometry/garmentBuilder';
import { createMappedLandmarkBuffer } from '../../tracking/landmarkMapper';
import { TRACKED_LANDMARK_INDICES } from '../../vision/config';
import { computeGarmentPlacement, createGarmentPlacementResult } from '../garmentPlacement';
import {
  createRigSolverState,
  updateGarmentRigFromLandmarks,
} from '../poseRigSolver';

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

describe('updateGarmentRigFromLandmarks', () => {
  it('raises the screen-right sleeve upward when the right elbow and wrist are raised', () => {
    const built = buildProceduralGarment('longsleeve');
    const landmarks = createMappedLandmarkBuffer(33);
    const placement = createGarmentPlacementResult();

    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_SHOULDER, -0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER, 0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_ELBOW, -0.9, -0.2);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_WRIST, -1.1, -0.6);
    // Raise right arm upward (+Y)
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_ELBOW, 1.0, 0.7);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_WRIST, 1.1, 1.1);

    computeGarmentPlacement(landmarks, built.spec, placement);
    updateGarmentRigFromLandmarks(landmarks, placement, built.spec, built.bones);

    built.group.updateMatrixWorld(true);

    // Total screen-right upper arm Z rotation should be positive (+Y upward)
    const rightUpperTotalZ =
      built.bones.RightShoulder.rotation.z + built.bones.RightUpperArm.rotation.z;
    expect(rightUpperTotalZ).toBeGreaterThan(0.4);

    // Forearm world direction vector should point upward (+Y)
    const elbowWorld = new THREE.Vector3();
    const cuffWorld = new THREE.Vector3(0.4, 0, 0);
    built.bones.RightForearm.getWorldPosition(elbowWorld);
    built.bones.RightForearm.localToWorld(cuffWorld);
    expect(cuffWorld.y).toBeGreaterThan(elbowWorld.y);

    // Meanwhile screen-left arm pointing down should have positive Z rotation on -X bind pose -> cuff below elbow
    const leftElbowWorld = new THREE.Vector3();
    const leftCuffWorld = new THREE.Vector3(-0.4, 0, 0);
    built.bones.LeftForearm.getWorldPosition(leftElbowWorld);
    built.bones.LeftForearm.localToWorld(leftCuffWorld);
    expect(leftCuffWorld.y).toBeLessThan(leftElbowWorld.y);

    disposeGarmentGroup(built.group);
  });

  it('pairs arms correctly in unmirrored orientation when landmark 11 is on screen right', () => {
    const built = buildProceduralGarment('longsleeve');
    const landmarks = createMappedLandmarkBuffer(33);
    const placement = createGarmentPlacementResult();

    // Unmirrored: anatomical left (11,13,15) on +X screen-right, raised UP
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_SHOULDER, 0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_ELBOW, 1.0, 0.8);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_WRIST, 1.2, 1.2);

    // Anatomical right (12,14,16) on -X screen-left, hanging DOWN
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER, -0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_ELBOW, -0.8, -0.2);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_WRIST, -0.9, -0.7);

    computeGarmentPlacement(landmarks, built.spec, placement);
    updateGarmentRigFromLandmarks(landmarks, placement, built.spec, built.bones);
    built.group.updateMatrixWorld(true);

    // Screen-right garment sleeve (+X) must follow the raised arm (+Y)
    const rightCuffWorld = new THREE.Vector3(0.4, 0, 0);
    const rightElbowWorld = new THREE.Vector3();
    built.bones.RightForearm.getWorldPosition(rightElbowWorld);
    built.bones.RightForearm.localToWorld(rightCuffWorld);
    expect(rightCuffWorld.y).toBeGreaterThan(rightElbowWorld.y);

    // Screen-left garment sleeve (-X) must hang down (-Y)
    const leftCuffWorld = new THREE.Vector3(-0.4, 0, 0);
    const leftElbowWorld = new THREE.Vector3();
    built.bones.LeftForearm.getWorldPosition(leftElbowWorld);
    built.bones.LeftForearm.localToWorld(leftCuffWorld);
    expect(leftCuffWorld.y).toBeLessThan(leftElbowWorld.y);

    disposeGarmentGroup(built.group);
  });

  it('falls back to resting sleeve angle when elbows are invalid', () => {
    const built = buildProceduralGarment('crewneck');
    const landmarks = createMappedLandmarkBuffer(33);
    const placement = createGarmentPlacementResult();

    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_SHOULDER, -0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER, 0.5, 0.3);

    computeGarmentPlacement(landmarks, built.spec, placement);
    updateGarmentRigFromLandmarks(landmarks, placement, built.spec, built.bones);

    expect(built.bones.LeftShoulder.rotation.z).toBeCloseTo(built.spec.sleeveAngleRad * 0.25, 5);
    expect(built.bones.LeftUpperArm.rotation.z).toBeCloseTo(built.spec.sleeveAngleRad * 0.75, 5);
    expect(built.bones.RightForearm.rotation.z).toBe(0);

    disposeGarmentGroup(built.group);
  });

  it('prevents +-PI teleport flips when crossing an arm inward and caps clavicle rotation', () => {
    const built = buildProceduralGarment('longsleeve');
    const landmarks = createMappedLandmarkBuffer(33);
    const placement = createGarmentPlacementResult();
    const rigState = createRigSolverState();

    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_SHOULDER, -0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER, 0.5, 0.3);

    // Frame 1: right arm hanging down and inward (dx = -0.3, dy = -0.6) -> negative downward angle
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_ELBOW, 0.2, -0.3);
    computeGarmentPlacement(landmarks, built.spec, placement);
    updateGarmentRigFromLandmarks(landmarks, placement, built.spec, built.bones, rigState);
    const frame1Total =
      built.bones.RightShoulder.rotation.z + built.bones.RightUpperArm.rotation.z;
    expect(frame1Total).toBeLessThan(-1.0);

    // Frame 2: elbow jitter crosses y = 0 while still inward (dx = -0.5, dy = +0.02)
    // Without branch continuity, atan2(+0.02, -0.5) = +3.10 would flip straight UP (+1.45)!
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_ELBOW, 0.0, 0.32);
    updateGarmentRigFromLandmarks(landmarks, placement, built.spec, built.bones, rigState);
    const frame2Total =
      built.bones.RightShoulder.rotation.z + built.bones.RightUpperArm.rotation.z;
    expect(frame2Total).toBeLessThan(0);

    // High overhead raise caps RightShoulder clavicle rotation at <= 0.22 rad
    rigState.right.initialized = false;
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_ELBOW, 0.65, 1.1);
    updateGarmentRigFromLandmarks(landmarks, placement, built.spec, built.bones, rigState);
    expect(built.bones.RightShoulder.rotation.z).toBeLessThanOrEqual(0.22);

    disposeGarmentGroup(built.group);
  });

  it('holds last valid arm angle during brief elbow occlusion before decaying', () => {
    const built = buildProceduralGarment('longsleeve');
    const landmarks = createMappedLandmarkBuffer(33);
    const placement = createGarmentPlacementResult();
    const rigState = createRigSolverState();

    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_SHOULDER, -0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER, 0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_ELBOW, 1.0, 0.8);

    computeGarmentPlacement(landmarks, built.spec, placement);
    updateGarmentRigFromLandmarks(landmarks, placement, built.spec, built.bones, rigState);
    const raisedTotal =
      built.bones.RightShoulder.rotation.z + built.bones.RightUpperArm.rotation.z;
    expect(raisedTotal).toBeGreaterThan(0.5);

    // Drop elbow visibility for 3 frames -> holds exact angle without snapping down
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_ELBOW, 1.0, 0.8, 0.1);
    for (let i = 0; i < 3; i += 1) {
      updateGarmentRigFromLandmarks(landmarks, placement, built.spec, built.bones, rigState);
    }
    const heldTotal =
      built.bones.RightShoulder.rotation.z + built.bones.RightUpperArm.rotation.z;
    expect(heldTotal).toBeCloseTo(raisedTotal, 5);

    // After >6 missing frames, gently decays toward resting angle
    for (let i = 0; i < 10; i += 1) {
      updateGarmentRigFromLandmarks(landmarks, placement, built.spec, built.bones, rigState);
    }
    const decayedTotal =
      built.bones.RightShoulder.rotation.z + built.bones.RightUpperArm.rotation.z;
    expect(decayedTotal).toBeLessThan(raisedTotal);

    disposeGarmentGroup(built.group);
  });

  it('drives 3D forward sleeve swing (+Z) and chest forward pitch from worldLandmarks', () => {
    const built = buildProceduralGarment('longsleeve');
    const landmarks = createMappedLandmarkBuffer(33);
    const placement = createGarmentPlacementResult();
    const rigState = createRigSolverState();

    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_SHOULDER, -0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER, 0.5, 0.3);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.LEFT_HIP, -0.4, -0.9);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_HIP, 0.4, -0.9);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_ELBOW, 0.85, 0.15);
    setPoint(landmarks, TRACKED_LANDMARK_INDICES.RIGHT_WRIST, 0.9, 0.1);

    const worldLandmarks = Array.from({ length: 33 }, () => ({
      x: 0,
      y: 0,
      z: 0,
      visibility: 0.95,
    }));
    // Lean shoulders forward (-Z relative to hips) and reach right arm forward toward camera (-Z)
    worldLandmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER] = { x: -0.2, y: -0.2, z: -0.08, visibility: 0.95 };
    worldLandmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER] = { x: 0.2, y: -0.2, z: -0.08, visibility: 0.95 };
    worldLandmarks[TRACKED_LANDMARK_INDICES.LEFT_HIP] = { x: -0.15, y: 0.3, z: 0.04, visibility: 0.95 };
    worldLandmarks[TRACKED_LANDMARK_INDICES.RIGHT_HIP] = { x: 0.15, y: 0.3, z: 0.04, visibility: 0.95 };
    worldLandmarks[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW] = { x: 0.35, y: -0.05, z: -0.28, visibility: 0.95 };
    worldLandmarks[TRACKED_LANDMARK_INDICES.RIGHT_WRIST] = { x: 0.38, y: -0.02, z: -0.52, visibility: 0.95 };

    computeGarmentPlacement(landmarks, built.spec, placement, undefined, {
      mirrored: true,
      worldLandmarks,
    });
    for (let i = 0; i < 6; i += 1) {
      updateGarmentRigFromLandmarks(landmarks, placement, built.spec, built.bones, rigState, worldLandmarks);
    }

    built.group.updateMatrixWorld(true);

    // Chest leans forward (+X rotation)
    expect(built.bones.Chest.rotation.x).toBeGreaterThan(0.05);

    // Screen-right sleeve swings forward toward +Z
    const shoulderWorld = new THREE.Vector3();
    const cuffWorld = new THREE.Vector3(0.4, 0, 0);
    built.bones.RightUpperArm.getWorldPosition(shoulderWorld);
    built.bones.RightForearm.localToWorld(cuffWorld);
    expect(cuffWorld.z).toBeGreaterThan(shoulderWorld.z + 0.1);

    disposeGarmentGroup(built.group);
  });
});

