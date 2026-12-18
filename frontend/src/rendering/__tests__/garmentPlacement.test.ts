import { describe, expect, it } from 'vitest';
import {
  FALLBACK_TORSO_TO_SHOULDER_RATIO,
  GARMENT_SHOULDER_FIT_MULTIPLIER,
  GARMENT_TORSO_HEIGHT_MULTIPLIER,
  getGarmentTemplate,
} from '../../geometry/garmentTemplates';
import { createMappedLandmarkBuffer } from '../../tracking/landmarkMapper';
import { TRACKED_LANDMARK_INDICES } from '../../vision/config';
import {
  computeGarmentPlacement,
  computeTorsoYawFromWorldLandmarks,
  createGarmentPlacementResult,
  createPlacementStabilityState,
} from '../garmentPlacement';

describe('computeGarmentPlacement', () => {
  it('hides garment when shoulder landmarks are invalid', () => {
    const landmarks = createMappedLandmarkBuffer(33);
    const out = createGarmentPlacementResult();
    const spec = getGarmentTemplate('crewneck');

    computeGarmentPlacement(landmarks, spec, out);
    expect(out.visible).toBe(false);
    expect(out.anchored).toBe(false);
  });

  it('anchors collar/shoulder midpoint and scales relative to shoulders and hips', () => {
    const landmarks = createMappedLandmarkBuffer(33);
    const spec = getGarmentTemplate('crewneck');
    const out = createGarmentPlacementResult();

    landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER] = {
      index: 11,
      x: -0.5,
      y: 0.4,
      z: 0,
      ndcX: 0,
      ndcY: 0,
      mirroredX: 0,
      visibility: 0.95,
      isValid: true,
    };
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER] = {
      index: 12,
      x: 0.5,
      y: 0.4,
      z: 0,
      ndcX: 0,
      ndcY: 0,
      mirroredX: 0,
      visibility: 0.95,
      isValid: true,
    };
    landmarks[TRACKED_LANDMARK_INDICES.LEFT_HIP] = {
      index: 23,
      x: -0.4,
      y: -1.0,
      z: 0,
      ndcX: 0,
      ndcY: 0,
      mirroredX: 0,
      visibility: 0.9,
      isValid: true,
    };
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_HIP] = {
      index: 24,
      x: 0.4,
      y: -1.0,
      z: 0,
      ndcX: 0,
      ndcY: 0,
      mirroredX: 0,
      visibility: 0.9,
      isValid: true,
    };

    computeGarmentPlacement(landmarks, spec, out);
    expect(out.visible).toBe(true);
    expect(out.anchored).toBe(true);
    expect(out.hipFallbackActive).toBe(false);
    expect(out.shoulderWidthScene).toBeCloseTo(1.0, 6);
    expect(out.rotationZ).toBeCloseTo(0, 6);
    expect(out.scale.x).toBeCloseTo(GARMENT_SHOULDER_FIT_MULTIPLIER / spec.torsoWidth, 5);
    expect(out.scale.y).toBeCloseTo((1.4 * GARMENT_TORSO_HEIGHT_MULTIPLIER) / spec.torsoLength, 5);

    // Garment shoulder anchor localY * scaleY + garment center Y should equal shoulder midpoint Y (0.4)
    const reconstructedShoulderY =
      out.position.y + spec.torsoLength * spec.shoulderAnchorYRatio * out.scale.y;
    expect(reconstructedShoulderY).toBeCloseTo(0.4, 5);
  });

  it('activates torso-ratio fallback when hips are cropped below frame and keeps roll upright when mirrored', () => {
    const landmarks = createMappedLandmarkBuffer(33);
    const spec = getGarmentTemplate('oversized');
    const out = createGarmentPlacementResult();

    // Unmirrored order where landmark 11 has larger X than landmark 12
    landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER] = {
      index: 11,
      x: 0.4,
      y: 0.5,
      z: 0,
      ndcX: 0,
      ndcY: 0,
      mirroredX: 0,
      visibility: 0.9,
      isValid: true,
    };
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER] = {
      index: 12,
      x: -0.4,
      y: 0.3,
      z: 0,
      ndcX: 0,
      ndcY: 0,
      mirroredX: 0,
      visibility: 0.9,
      isValid: true,
    };

    computeGarmentPlacement(landmarks, spec, out);
    expect(out.visible).toBe(true);
    expect(out.hipFallbackActive).toBe(true);
    expect(Math.abs(out.rotationZ)).toBeLessThan(Math.PI / 2);

    const expectedShoulderW = Math.hypot(0.8, 0.2);
    const expectedTorsoH = expectedShoulderW * FALLBACK_TORSO_TO_SHOULDER_RATIO;
    expect(out.scale.y).toBeCloseTo(
      (expectedTorsoH * GARMENT_TORSO_HEIGHT_MULTIPLIER) / spec.torsoLength,
      5,
    );
  });

  it('prevents chest shrinkage when raising both arms pinches shoulder landmarks inward', () => {
    const landmarks = createMappedLandmarkBuffer(33);
    const spec = getGarmentTemplate('crewneck');
    const out = createGarmentPlacementResult();
    const stability = createPlacementStabilityState();

    // Resting pose: shoulder width = 1.0, elbows below shoulders
    landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER] = {
      index: 11, x: -0.5, y: 0.3, z: 0, ndcX: 0, ndcY: 0, mirroredX: 0, visibility: 0.95, isValid: true,
    };
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER] = {
      index: 12, x: 0.5, y: 0.3, z: 0, ndcX: 0, ndcY: 0, mirroredX: 0, visibility: 0.95, isValid: true,
    };
    landmarks[TRACKED_LANDMARK_INDICES.LEFT_ELBOW] = {
      index: 13, x: -0.7, y: -0.2, z: 0, ndcX: 0, ndcY: 0, mirroredX: 0, visibility: 0.95, isValid: true,
    };
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW] = {
      index: 14, x: 0.7, y: -0.2, z: 0, ndcX: 0, ndcY: 0, mirroredX: 0, visibility: 0.95, isValid: true,
    };

    computeGarmentPlacement(landmarks, spec, out, stability);
    const restingScaleX = out.scale.x;

    // Raise both arms overhead and simulate MediaPipe pinching shoulders inward by 35% (width = 0.65)
    landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER].x = -0.325;
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER].x = 0.325;
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER].y = 0.42;
    landmarks[TRACKED_LANDMARK_INDICES.LEFT_ELBOW].y = 0.7;
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW].y = 0.85;

    computeGarmentPlacement(landmarks, spec, out, stability);
    expect(out.scale.x).toBeGreaterThanOrEqual(restingScaleX * 0.93);
    expect(Math.abs(out.rotationZ)).toBeLessThan(0.15);
  });

  it('computes calibrated torso yawY from worldLandmarks and de-projects side-turned shoulder width', () => {
    const worldLandmarks = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }));
    // Left shoulder (11) turned closer (-Z) and right shoulder (12) farther (+Z), ~45 deg turn
    worldLandmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER] = { x: 0.14, y: -0.2, z: -0.14 };
    worldLandmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER] = { x: -0.14, y: -0.2, z: 0.14 };

    const mirroredYaw = computeTorsoYawFromWorldLandmarks(worldLandmarks, true);
    const unmirroredYaw = computeTorsoYawFromWorldLandmarks(worldLandmarks, false);

    // Mirrored: -X left side turns toward +Z camera -> positive rotation.y
    expect(mirroredYaw).toBeCloseTo(Math.PI / 4, 4);
    // Unmirrored: +X left side turns toward +Z camera -> negative rotation.y
    expect(unmirroredYaw).toBeCloseTo(-Math.PI / 4, 4);

    // Verify de-projection preserves scaleX when 2D projected shoulder span narrows by cos(45 deg)
    const landmarks = createMappedLandmarkBuffer(33);
    const spec = getGarmentTemplate('crewneck');
    const out = createGarmentPlacementResult();
    const stability = createPlacementStabilityState();
    const cos45 = Math.cos(Math.PI / 4);

    landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER] = {
      index: 11, x: -0.5 * cos45, y: 0.3, z: 0, ndcX: 0, ndcY: 0, mirroredX: 0, visibility: 0.95, isValid: true,
    };
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER] = {
      index: 12, x: 0.5 * cos45, y: 0.3, z: 0, ndcX: 0, ndcY: 0, mirroredX: 0, visibility: 0.95, isValid: true,
    };

    computeGarmentPlacement(landmarks, spec, out, stability, {
      mirrored: true,
      worldLandmarks,
      timestampMs: 100,
    });

    expect(out.rotationY).toBeCloseTo(Math.PI / 4, 4);
    expect(out.shoulderWidthScene).toBeCloseTo(1.0, 3);
  });

  it('rejects hallucinated shoulders on nose/face and enforces ear-span minimum width', () => {
    const landmarks = createMappedLandmarkBuffer(33);
    const spec = getGarmentTemplate('crewneck');
    const out = createGarmentPlacementResult();
    const stability = createPlacementStabilityState();

    // Hallucinated shoulders placed at mouth/nose height (y = 0.50 when nose.y = 0.52)
    landmarks[TRACKED_LANDMARK_INDICES.NOSE] = {
      index: 0, x: 0, y: 0.52, z: 0, ndcX: 0, ndcY: 0, mirroredX: 0, visibility: 0.95, isValid: true,
    };
    landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER] = {
      index: 11, x: -0.2, y: 0.5, z: 0, ndcX: 0, ndcY: 0, mirroredX: 0, visibility: 0.85, isValid: true,
    };
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER] = {
      index: 12, x: 0.2, y: 0.5, z: 0, ndcX: 0, ndcY: 0, mirroredX: 0, visibility: 0.85, isValid: true,
    };

    computeGarmentPlacement(landmarks, spec, out, stability);
    expect(out.visible).toBe(false);
    expect(out.anchored).toBe(false);

    // Valid shoulders below nose, with ears (7, 8) spanning 0.40 -> floor >= 0.40 * 1.85 = 0.74
    landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER].y = 0.2;
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER].y = 0.2;
    landmarks[7] = {
      index: 7, x: -0.2, y: 0.55, z: 0, ndcX: 0, ndcY: 0, mirroredX: 0, visibility: 0.95, isValid: true,
    };
    landmarks[8] = {
      index: 8, x: 0.2, y: 0.55, z: 0, ndcX: 0, ndcY: 0, mirroredX: 0, visibility: 0.95, isValid: true,
    };

    computeGarmentPlacement(landmarks, spec, out, stability);
    expect(out.visible).toBe(true);
    expect(out.shoulderWidthScene).toBeCloseTo(0.74, 4);
  });
});

