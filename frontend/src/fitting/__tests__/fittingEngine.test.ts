import { describe, expect, it } from 'vitest';
import { buildProceduralGarment, disposeGarmentGroup } from '../../geometry/garmentBuilder';
import { getGarmentTemplate } from '../../geometry/garmentTemplates';
import { computeGarmentPlacement, createGarmentPlacementResult } from '../../rendering/garmentPlacement';
import { createRigSolverState, updateGarmentRigFromLandmarks } from '../../rendering/poseRigSolver';
import { createMappedLandmarkBuffer } from '../../tracking/landmarkMapper';
import { TRACKED_LANDMARK_INDICES } from '../../vision/config';
import { estimateBodyMeasurements } from '../bodyMeasurements';
import { BodyProfileEstimator } from '../bodyProfileEstimator';
import { resolveGarmentFitParameters } from '../fitPresets';
import { solveGarmentFit } from '../fitSolver';
import { FittingManager } from '../fittingManager';
import { applyGarmentConstraints, getGarmentConstraints } from '../garmentConstraints';

function buildValidUpperBody(scale = 1, visibility = 0.95) {
  const buf = createMappedLandmarkBuffer(33);
  const setPt = (idx: number, x: number, y: number, vis = visibility) => {
    buf[idx] = {
      index: idx,
      x: x * scale,
      y: y * scale,
      z: 0,
      ndcX: 0,
      ndcY: 0,
      mirroredX: 0,
      visibility: vis,
      isValid: vis >= 0.5,
    };
  };

  setPt(TRACKED_LANDMARK_INDICES.NOSE, 0, 0.85);
  setPt(TRACKED_LANDMARK_INDICES.LEFT_SHOULDER, -0.5, 0.35);
  setPt(TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER, 0.5, 0.35);
  setPt(TRACKED_LANDMARK_INDICES.LEFT_ELBOW, -0.78, -0.18);
  setPt(TRACKED_LANDMARK_INDICES.RIGHT_ELBOW, 0.78, -0.18);
  setPt(TRACKED_LANDMARK_INDICES.LEFT_WRIST, -0.86, -0.68);
  setPt(TRACKED_LANDMARK_INDICES.RIGHT_WRIST, 0.86, -0.68);
  setPt(TRACKED_LANDMARK_INDICES.LEFT_HIP, -0.4, -0.95);
  setPt(TRACKED_LANDMARK_INDICES.RIGHT_HIP, 0.4, -0.95);
  return buf;
}

describe('Garment Fitting Engine', () => {
  it('estimates all relative upper-body measurements and rejects impossible shoulder positions', () => {
    const valid = buildValidUpperBody(1.0);
    const m = estimateBodyMeasurements(valid);

    expect(m.confidence.isReliable).toBe(true);
    expect(m.confidence.hipEstimated).toBe(false);
    expect(m.shoulderWidth).toBeCloseTo(1.0, 2);
    expect(m.torsoLength).toBeCloseTo(1.3, 2);
    expect(m.hipWidth).toBeCloseTo(0.8, 2);
    expect(m.torsoWidth).toBeGreaterThan(0.85);
    expect(m.upperArmLength).toBeGreaterThan(0.5);
    expect(m.forearmLength).toBeGreaterThan(0.45);
    expect(m.shoulderToHipRatio).toBeCloseTo(1.25, 2);
    expect(m.torsoAspectRatio).toBeGreaterThan(1.1);

    // Impossible anatomy: shoulders higher than nose -> rejected safely
    const invalid = buildValidUpperBody(1.0);
    invalid[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER].y = 1.2;
    invalid[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER].y = 1.2;
    const rejected = estimateBodyMeasurements(invalid);
    expect(rejected.confidence.isReliable).toBe(false);
    expect(rejected.shoulderWidth).toBe(0);
  });

  it('stabilizes BodyProfileEstimator, ignores unreliable frames, and adapts to sustained user distance shifts', () => {
    const estimator = new BodyProfileEstimator();
    estimator.initialize();

    const frame1 = estimateBodyMeasurements(buildValidUpperBody(1.0));
    const p1 = estimator.update(frame1, 1 / 30);
    expect(p1.initialized).toBe(true);
    expect(p1.measurements.shoulderWidth).toBeCloseTo(1.0, 2);

    // Unreliable frame must not corrupt stable baseline
    const noisy = estimateBodyMeasurements(buildValidUpperBody(3.0, 0.1));
    const pNoisy = estimator.update(noisy, 1 / 30);
    expect(pNoisy.measurements.shoulderWidth).toBeCloseTo(1.0, 2);

    // Moving user closer (scale 1.4x) across >=4 reliable frames shifts baseline smoothly upward
    for (let i = 0; i < 6; i += 1) {
      estimator.update(estimateBodyMeasurements(buildValidUpperBody(1.4)), 1 / 30);
    }
    const pShifted = estimator.getProfile();
    expect(pShifted.measurements.shoulderWidth).toBeGreaterThan(1.18);

    estimator.dispose();
  });

  it('solves non-uniform fit presets (Slim vs Oversized) and preserves constraints on frame transitions', () => {
    const estimator = new BodyProfileEstimator();
    estimator.initialize();
    const profile = estimator.update(estimateBodyMeasurements(buildValidUpperBody(1.0)), 1 / 30);
    const spec = getGarmentTemplate('crewneck');
    const constraints = getGarmentConstraints('crewneck');

    const slimFit = solveGarmentFit(profile, spec, resolveGarmentFitParameters('slim', 'crewneck'));
    const oversizedFit = solveGarmentFit(
      profile,
      spec,
      resolveGarmentFitParameters('oversized', 'crewneck'),
    );

    expect(oversizedFit.widthScale).toBeGreaterThan(slimFit.widthScale);
    expect(oversizedFit.shoulderAdjustment).toBeGreaterThan(slimFit.shoulderAdjustment);
    expect(oversizedFit.sleeveRadiusAdjustment).toBeGreaterThan(slimFit.sleeveRadiusAdjustment);
    // Oversized ease expands width more aggressively than vertical length (not uniform scaling)
    const widthIncrease = oversizedFit.widthScale / slimFit.widthScale;
    const heightIncrease = oversizedFit.heightScale / slimFit.heightScale;
    expect(widthIncrease).toBeGreaterThan(heightIncrease);
    expect(oversizedFit.verticalAnchorShiftRatio).toBeGreaterThan(0);

    // Constrain an extreme spike and verify frame delta limit + unreliable hold
    const extreme = { ...oversizedFit, widthScale: 12.0, heightScale: 0.05 };
    const prevConstrained = applyGarmentConstraints(
      slimFit,
      profile.measurements.confidence,
      null,
      constraints,
      1 / 60,
    );
    const stepConstrained = applyGarmentConstraints(
      extreme,
      profile.measurements.confidence,
      prevConstrained,
      constraints,
      1 / 60,
    );
    expect(stepConstrained.constrained).toBe(true);
    expect(stepConstrained.widthScale - prevConstrained.widthScale).toBeLessThanOrEqual(
      constraints.maxFrameDelta + 1e-6,
    );

    const heldUnreliable = applyGarmentConstraints(
      slimFit,
      { ...profile.measurements.confidence, isReliable: false },
      stepConstrained,
      constraints,
      1 / 60,
    );
    expect(heldUnreliable.widthScale).toBeCloseTo(stepConstrained.widthScale, 6);
  });

  it('integrates FittingManager cleanly with GarmentPlacement and PoseRigSolver without mutating base bone offsets', () => {
    const manager = new FittingManager('crewneck');
    manager.initialize();
    manager.setFitPreset('oversized');

    const landmarks = buildValidUpperBody(1.0);
    // Raise both arms slightly to trigger clavicle lift & chest expansion
    landmarks[TRACKED_LANDMARK_INDICES.LEFT_ELBOW].y = 0.45;
    landmarks[TRACKED_LANDMARK_INDICES.RIGHT_ELBOW].y = 0.45;

    let result = manager.update(landmarks, undefined, 1 / 30);
    for (let i = 0; i < 6; i += 1) {
      result = manager.update(landmarks, undefined, 1 / 30);
    }

    expect(result.preset).toBe('oversized');
    expect(result.profile.initialized).toBe(true);
    expect(result.deformation.clavicleLiftY).toBeGreaterThan(0);
    expect(result.deformation.spineScaleX).toBeGreaterThan(1.0);

    const built = buildProceduralGarment('crewneck');
    const placement = createGarmentPlacementResult();
    computeGarmentPlacement(landmarks, built.spec, placement, undefined, {
      fittingResult: result,
    });
    expect(placement.scale.x).toBeCloseTo(result.widthScale, 5);
    expect(placement.scale.y).toBeCloseTo(result.heightScale, 5);

    const rigState = createRigSolverState();
    const initialLeftBaseX = built.bones.LeftShoulder.position.x;
    updateGarmentRigFromLandmarks(
      landmarks,
      placement,
      built.spec,
      built.bones,
      rigState,
      undefined,
      result.deformation,
    );
    const afterOneUpdateX = built.bones.LeftShoulder.position.x;
    updateGarmentRigFromLandmarks(
      landmarks,
      placement,
      built.spec,
      built.bones,
      rigState,
      undefined,
      result.deformation,
    );
    // Repeated updates must not drift bone position cumulatively
    expect(built.bones.LeftShoulder.position.x).toBeCloseTo(afterOneUpdateX, 6);
    expect(afterOneUpdateX).toBeLessThan(initialLeftBaseX);
    expect(built.bones.Spine.scale.x).toBeCloseTo(result.deformation.spineScaleX, 5);

    manager.dispose();
    disposeGarmentGroup(built.group);
  });
});

