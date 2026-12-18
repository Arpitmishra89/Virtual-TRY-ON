import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockRendererDispose = vi.fn();
const mockRendererSetSize = vi.fn();
const mockRendererSetPixelRatio = vi.fn();
const mockRendererSetClearColor = vi.fn();
const mockRendererSetRenderTarget = vi.fn();
const mockRendererClear = vi.fn();
const mockRendererRender = vi.fn();

vi.mock('three', async () => {
  const actual = await vi.importActual<typeof import('three')>('three');
  return {
    ...actual,
    WebGLRenderer: vi.fn().mockImplementation(() => ({
      setClearColor: mockRendererSetClearColor,
      setPixelRatio: mockRendererSetPixelRatio,
      setSize: mockRendererSetSize,
      setRenderTarget: mockRendererSetRenderTarget,
      clear: mockRendererClear,
      render: mockRendererRender,
      dispose: mockRendererDispose,
      autoClear: true,
    })),
  };
});

vi.mock('@mediapipe/tasks-vision', () => ({
  PoseLandmarker: {
    POSE_CONNECTIONS: [
      { start: 11, end: 12 },
      { start: 11, end: 13 },
      { start: 13, end: 15 },
    ],
  },
}));

import * as THREE from 'three';
import type { PoseService } from '../../vision/poseService';
import { RENDERER_MAX_DPR, TryOnRenderer, computeClampedDpr } from '../tryOnRenderer';

describe('computeClampedDpr', () => {
  it('caps DPR at RENDERER_MAX_DPR (1.5)', () => {
    expect(computeClampedDpr(3)).toBe(RENDERER_MAX_DPR);
    expect(computeClampedDpr(1.25)).toBe(1.25);
    expect(computeClampedDpr(undefined)).toBe(1);
    expect(computeClampedDpr(0)).toBe(1);
  });
});

describe('TryOnRenderer', () => {
  let disconnectMock: ReturnType<typeof vi.fn>;
  let observeMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    disconnectMock = vi.fn();
    observeMock = vi.fn();

    vi.stubGlobal(
      'ResizeObserver',
      vi.fn().mockImplementation(() => ({
        observe: observeMock,
        disconnect: disconnectMock,
      })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('initializes transparent WebGLRenderer, resizes responsively, and disposes resources', () => {
    const container = document.createElement('div');
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      width: 960,
      height: 540,
      top: 0,
      left: 0,
      bottom: 540,
      right: 960,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const canvas = document.createElement('canvas');
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 42);
    const cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const boxDisposeSpy = vi.spyOn(THREE.BoxGeometry.prototype, 'dispose');
    const capsuleDisposeSpy = vi.spyOn(THREE.CapsuleGeometry.prototype, 'dispose');
    const sphereDisposeSpy = vi.spyOn(THREE.SphereGeometry.prototype, 'dispose');
    const matDisposeSpy = vi.spyOn(THREE.MeshStandardMaterial.prototype, 'dispose');

    const renderer = new TryOnRenderer({
      canvas,
      container,
      mirrored: true,
    });

    expect(mockRendererSetClearColor).toHaveBeenCalledWith(0x000000, 0);
    expect(mockRendererSetSize).toHaveBeenCalledWith(960, 540, false);
    expect(observeMock).toHaveBeenCalledWith(container);
    expect(renderer.isMirrored()).toBe(true);

    renderer.setMirrored(false);
    expect(renderer.isMirrored()).toBe(false);

    renderer.start();
    expect(rafSpy).toHaveBeenCalled();

    renderer.resize(640, 360);
    expect(mockRendererSetSize).toHaveBeenLastCalledWith(640, 360, false);
    expect(renderer.getTelemetrySnapshot().renderer).toMatchObject({ width: 640, height: 360 });

    const rtDisposeSpy = vi.spyOn(THREE.WebGLRenderTarget.prototype, 'dispose');
    const shaderDisposeSpy = vi.spyOn(THREE.ShaderMaterial.prototype, 'dispose');

    renderer.dispose();
    expect(renderer.isDisposed()).toBe(true);
    expect(cancelRafSpy).toHaveBeenCalledWith(42);
    expect(disconnectMock).toHaveBeenCalledTimes(1);
    expect(boxDisposeSpy).toHaveBeenCalledTimes(1);
    expect(capsuleDisposeSpy).toHaveBeenCalledTimes(1);
    expect(sphereDisposeSpy).toHaveBeenCalledTimes(2);
    expect(rtDisposeSpy).toHaveBeenCalledTimes(1);
    expect(shaderDisposeSpy).toHaveBeenCalledTimes(1);
    expect(matDisposeSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(mockRendererDispose).toHaveBeenCalledTimes(1);
  });

  it('handles webglcontextlost and webglcontextrestored events', () => {
    const container = document.createElement('div');
    const canvas = document.createElement('canvas');
    const onContextLost = vi.fn();
    const onContextRestored = vi.fn();

    const renderer = new TryOnRenderer({
      canvas,
      container,
      onContextLost,
      onContextRestored,
    });

    const lostEvent = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lostEvent);
    expect(lostEvent.defaultPrevented).toBe(true);
    expect(onContextLost).toHaveBeenCalledTimes(1);
    expect(renderer.getTelemetrySnapshot().renderer.contextLost).toBe(true);

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(onContextRestored).toHaveBeenCalledTimes(1);
    expect(renderer.getTelemetrySnapshot().renderer.contextLost).toBe(false);

    renderer.dispose();
  });

  it('processes pose landmarks on frame tick and updates tracked keypoint telemetry', () => {
    const container = document.createElement('div');
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      width: 640,
      height: 360,
      top: 0,
      left: 0,
      bottom: 360,
      right: 640,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const canvas = document.createElement('canvas');
    let rafCallback: FrameRequestCallback | null = null;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallback = cb;
      return 1;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const landmarks = Array.from({ length: 33 }, (_, i) => {
      if (i === 0) return { x: 0.5, y: 0.2, z: 0, visibility: 0.95 };
      if (i === 11) return { x: 0.35, y: 0.35, z: 0, visibility: 0.95 };
      if (i === 12) return { x: 0.65, y: 0.35, z: 0, visibility: 0.95 };
      return { x: 0.5, y: 0.4, z: 0, visibility: 0.95 };
    });

    const mockPoseService = {
      isReady: () => true,
      getActiveDelegate: () => 'GPU' as const,
      getModelVariant: () => 'lite' as const,
      resetFrameTracking: vi.fn(),
      detectFrame: vi.fn().mockReturnValue({
        skipped: false,
        landmarks,
        worldLandmarks: [],
        inferenceMs: 8.4,
      }),
    } as unknown as PoseService;

    const renderer = new TryOnRenderer({
      canvas,
      container,
      poseService: mockPoseService,
    });
    renderer.setPoseStatus('ready');
    renderer.setVideoElement(document.createElement('video'));
    renderer.start();

    expect(rafCallback).not.toBeNull();
    rafCallback!(performance.now() + 300);

    const telemetry = renderer.getTelemetrySnapshot();
    expect(telemetry.pose.hasPose).toBe(true);
    expect(telemetry.pose.visibleLandmarksCount).toBe(33);
    expect(telemetry.pose.delegate).toBe('GPU');
    expect(telemetry.pose.trackedKeypoints.every((kp) => kp.visible)).toBe(true);
    expect(telemetry.garment.anchored).toBe(true);
    expect(telemetry.garment.visible).toBe(true);
    expect(telemetry.garment.templateId).toBe('crewneck');

    renderer.setTemplate('longsleeve');
    expect(renderer.getTelemetrySnapshot().garment.templateId).toBe('longsleeve');
    renderer.setShowRigSkeleton(true);

    renderer.dispose();
  });
});
