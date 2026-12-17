import { describe, expect, it } from 'vitest';
import {
  FALLBACK_TORSO_TO_SHOULDER_RATIO,
  GARMENT_SHOULDER_FIT_MULTIPLIER,
  GARMENT_TORSO_HEIGHT_MULTIPLIER,
  getGarmentTemplate,
} from '../../geometry/garmentTemplates';
import { createMappedLandmarkBuffer } from '../../tracking/landmarkMapper';
import { TRACKED_LANDMARK_INDICES } from '../../vision/config';
import { computeGarmentPlacement, createGarmentPlacementResult } from '../garmentPlacement';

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
});

