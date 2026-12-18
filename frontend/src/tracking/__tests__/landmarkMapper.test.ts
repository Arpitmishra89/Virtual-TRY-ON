import { describe, expect, it } from 'vitest';
import {
  computeCalibratedDepthContext,
  computeCameraFrustumAtPlane,
  createMappedLandmarkBuffer,
  createTrackedKeypointsBuffer,
  isLandmarkValid,
  mapNormalizedLandmarkToScene,
  mapPoseLandmarksToScene,
  mapWorldDepthToSceneZ,
  mirrorNormalizedX,
  normalizedToNdc,
  updateTrackedKeypointsStatus,
} from '../landmarkMapper';

describe('landmarkMapper', () => {
  it('computes perspective camera frustum dimensions at target plane', () => {
    // At fov=90 deg and distance=4, halfHeight = 4 * tan(45 deg) = 4
    const frustum = computeCameraFrustumAtPlane(90, 16 / 9, 4, 0);
    expect(frustum.halfHeight).toBeCloseTo(4, 5);
    expect(frustum.halfWidth).toBeCloseTo(4 * (16 / 9), 5);
    expect(frustum.height).toBeCloseTo(8, 5);
  });

  it('mirrors normalized X when mirrored=true and preserves X when mirrored=false', () => {
    expect(mirrorNormalizedX(0.25, true)).toBeCloseTo(0.75, 6);
    expect(mirrorNormalizedX(0.25, false)).toBeCloseTo(0.25, 6);
    expect(mirrorNormalizedX(0.5, true)).toBeCloseTo(0.5, 6);
  });

  it('converts normalized coordinates to Three.js NDC with Y-up inversion', () => {
    expect(normalizedToNdc(0, 0)).toEqual({ ndcX: -1, ndcY: 1 });
    expect(normalizedToNdc(1, 1)).toEqual({ ndcX: 1, ndcY: -1 });
    expect(normalizedToNdc(0.5, 0.5)).toEqual({ ndcX: 0, ndcY: 0 });
  });

  it('validates landmark visibility and finite coordinates', () => {
    expect(isLandmarkValid({ x: 0.5, y: 0.5, z: 0, visibility: 0.8 }, 0.5)).toBe(true);
    expect(isLandmarkValid({ x: 0.5, y: 0.5, z: 0, visibility: 0.2 }, 0.5)).toBe(false);
    expect(isLandmarkValid({ x: Number.NaN, y: 0.5, z: 0, visibility: 0.9 }, 0.5)).toBe(false);
    expect(isLandmarkValid(undefined, 0.5)).toBe(false);
  });

  it('maps mirrored image landmark onto Three.js camera plane consistently', () => {
    // Raw camera left shoulder at x=0.25, y=0.25 -> when mirrored, screen right x=0.75 -> ndcX=+0.5, ndcY=+0.5
    const mapped = mapNormalizedLandmarkToScene(
      11,
      { x: 0.25, y: 0.25, z: -0.4, visibility: 0.95 },
      {
        mirrored: true,
        frustumHalfWidth: 4,
        frustumHalfHeight: 2,
        planeZ: 0,
      },
    );

    expect(mapped.isValid).toBe(true);
    expect(mapped.mirroredX).toBeCloseTo(0.75, 6);
    expect(mapped.ndcX).toBeCloseTo(0.5, 6);
    expect(mapped.ndcY).toBeCloseTo(0.5, 6);
    expect(mapped.x).toBeCloseTo(2, 6);
    expect(mapped.y).toBeCloseTo(1, 6);
    // Depth stays calibrated at planeZ, never directly adopting MediaPipe z
    expect(mapped.z).toBe(0);
  });

  it('maps all 33 landmarks into preallocated buffer and updates tracked keypoints status', () => {
    const raw = Array.from({ length: 33 }, (_, i) => ({
      x: 0.5,
      y: 0.5,
      z: 0,
      visibility: i === 23 || i === 24 ? 0.1 : 0.92,
    }));

    const mappedBuf = createMappedLandmarkBuffer(33);
    const validCount = mapPoseLandmarksToScene(
      raw,
      {
        mirrored: false,
        frustumHalfWidth: 3,
        frustumHalfHeight: 2,
      },
      mappedBuf,
    );

    expect(validCount).toBe(31);

    const status = createTrackedKeypointsBuffer();
    updateTrackedKeypointsStatus(mappedBuf, status);

    const leftShoulder = status.find((item) => item.index === 11);
    const leftHip = status.find((item) => item.index === 23);
    expect(leftShoulder?.visible).toBe(true);
    expect(leftHip?.visible).toBe(false);
  });

  it('calibrates MediaPipe metric worldLandmarks depth into Three.js scene Z', () => {
    const worldLandmarks = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }));
    // 0.40 m shoulder span in world space -> 1.20 scene units => 3.0 sceneUnitsPerMeter
    worldLandmarks[11] = { x: 0.2, y: -0.2, z: 0.02 };
    worldLandmarks[12] = { x: -0.2, y: -0.2, z: -0.02 };
    // Wrist 0.25 m closer to camera (-Z in MediaPipe)
    worldLandmarks[16] = { x: -0.1, y: -0.1, z: -0.25 };
    // Elbow 0.15 m behind chest (+Z in MediaPipe)
    worldLandmarks[14] = { x: -0.25, y: 0.0, z: 0.15 };

    const expectedScale = 1.2 / Math.hypot(0.4, 0, 0.04);
    const depthCtx = computeCalibratedDepthContext(worldLandmarks, 1.2);
    expect(depthCtx.valid).toBe(true);
    expect(depthCtx.shoulderMidWorldZ).toBeCloseTo(0, 6);
    expect(depthCtx.sceneUnitsPerMeter).toBeCloseTo(expectedScale, 5);

    // Closer to camera in MediaPipe (-Z) -> positive +Z in Three.js
    expect(mapWorldDepthToSceneZ(worldLandmarks[16], depthCtx, 0)).toBeCloseTo(
      0.25 * expectedScale,
      5,
    );
    // Behind chest in MediaPipe (+Z) -> negative -Z in Three.js
    expect(mapWorldDepthToSceneZ(worldLandmarks[14], depthCtx, 0)).toBeCloseTo(
      -0.15 * expectedScale,
      5,
    );
  });
});

