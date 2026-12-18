import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockForVisionTasks,
  mockCreateFromOptions,
  mockDetectForVideo,
  mockClose,
} = vi.hoisted(() => ({
  mockForVisionTasks: vi.fn(),
  mockCreateFromOptions: vi.fn(),
  mockDetectForVideo: vi.fn(),
  mockClose: vi.fn(),
}));

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: {
    forVisionTasks: mockForVisionTasks,
  },
  PoseLandmarker: {
    createFromOptions: mockCreateFromOptions,
  },
}));

import { PoseService } from '../poseService';

function createMockVideo(overrides: Partial<{ readyState: number; videoWidth: number; videoHeight: number; currentTime: number }> = {}): HTMLVideoElement {
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { value: overrides.readyState ?? 4, configurable: true });
  Object.defineProperty(video, 'videoWidth', { value: overrides.videoWidth ?? 1280, configurable: true });
  Object.defineProperty(video, 'videoHeight', { value: overrides.videoHeight ?? 720, configurable: true });
  Object.defineProperty(video, 'currentTime', { value: overrides.currentTime ?? 0.5, writable: true, configurable: true });
  return video;
}

describe('PoseService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockForVisionTasks.mockResolvedValue({ wasmLoaderPath: 'mock' });
    mockCreateFromOptions.mockResolvedValue({
      detectForVideo: mockDetectForVideo,
      close: mockClose,
    });
    mockDetectForVideo.mockReturnValue({
      landmarks: [[{ x: 0.5, y: 0.3, z: 0, visibility: 0.99 }]],
      worldLandmarks: [[{ x: 0, y: 0, z: 0, visibility: 0.99 }]],
    });
  });

  it('initializes with GPU delegate by default', async () => {
    const service = new PoseService();
    const res = await service.init();

    expect(res.delegate).toBe('GPU');
    expect(service.getActiveDelegate()).toBe('GPU');
    expect(service.isReady()).toBe(true);
    expect(mockCreateFromOptions).toHaveBeenCalledTimes(1);

    service.dispose();
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(service.isReady()).toBe(false);
  });

  it('falls back to CPU delegate when GPU initialization fails', async () => {
    mockCreateFromOptions
      .mockRejectedValueOnce(new Error('WebGL delegate unsupported'))
      .mockResolvedValueOnce({
        detectForVideo: mockDetectForVideo,
        close: mockClose,
      });

    const service = new PoseService();
    const res = await service.init();

    expect(res.delegate).toBe('CPU');
    expect(service.getActiveDelegate()).toBe('CPU');
    expect(mockCreateFromOptions).toHaveBeenCalledTimes(2);
    expect(mockCreateFromOptions.mock.calls[1][1].baseOptions.delegate).toBe('CPU');

    service.dispose();
  });

  it('throws structured PoseError when both GPU and CPU delegates fail', async () => {
    mockCreateFromOptions
      .mockRejectedValueOnce(new Error('GPU fail'))
      .mockRejectedValueOnce(new Error('CPU fail'));

    const service = new PoseService();
    await expect(service.init()).rejects.toMatchObject({
      code: 'GPU_FALLBACK_FAILED',
    });
  });

  it('throws WASM_LOAD_FAILED when FilesetResolver fails', async () => {
    mockForVisionTasks.mockRejectedValueOnce(new Error('CDN unreachable'));

    const service = new PoseService();
    await expect(service.init()).rejects.toMatchObject({
      code: 'WASM_LOAD_FAILED',
    });
  });

  it('skips repeated inference when video.currentTime has not advanced and enforces monotonic timestamps', async () => {
    const service = new PoseService({ minInferenceIntervalMs: 0 });
    await service.init();

    const video = createMockVideo({ currentTime: 1.0 });

    const first = service.detectFrame(video, 100);
    expect(first.skipped).toBe(false);
    expect(first.landmarks).toHaveLength(1);
    expect(mockDetectForVideo).toHaveBeenCalledTimes(1);

    // Same currentTime -> skipped
    const duplicate = service.detectFrame(video, 120);
    expect(duplicate.skipped).toBe(true);
    expect(mockDetectForVideo).toHaveBeenCalledTimes(1);

    // Advance video time, pass non-increasing nowMs -> timestamp clamped strictly above previous
    Object.defineProperty(video, 'currentTime', { value: 1.033, configurable: true });
    const second = service.detectFrame(video, 90);
    expect(second.skipped).toBe(false);
    expect(mockDetectForVideo).toHaveBeenCalledTimes(2);
    expect(mockDetectForVideo.mock.calls[1][1]).toBe(101);

    service.dispose();
  });

  it('throws INFERENCE_FAILED if detectForVideo throws', async () => {
    const service = new PoseService({ minInferenceIntervalMs: 0 });
    await service.init();
    mockDetectForVideo.mockImplementationOnce(() => {
      throw new Error('WASM runtime error');
    });

    const video = createMockVideo({ currentTime: 2.0 });
    expect(() => service.detectFrame(video, 500)).toThrowError(
      expect.objectContaining({ code: 'INFERENCE_FAILED' }),
    );

    service.dispose();
  });

  it('closes PoseLandmarker cleanly if dispose() is called while init() is in flight', async () => {
    let resolveCreate: ((val: unknown) => void) | undefined;
    mockCreateFromOptions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );

    const service = new PoseService();
    const initPromise = service.init();

    // Wait a microtask so createFromOptions has been called
    await Promise.resolve();
    service.dispose();
    if (resolveCreate) {
      resolveCreate({
        detectForVideo: mockDetectForVideo,
        close: mockClose,
      });
    }

    await expect(initPromise).rejects.toMatchObject({
      code: 'MODEL_LOAD_FAILED',
    });
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(service.isDisposed()).toBe(true);
  });

  it('switches cleanly between Lite and Full pose models', async () => {
    const service = new PoseService({ modelVariant: 'lite' });
    await service.init();
    expect(service.getModelVariant()).toBe('lite');
    expect(mockCreateFromOptions.mock.calls[0][1].baseOptions.modelAssetPath).toContain(
      'pose_landmarker_lite',
    );

    await service.setModelVariant('full');
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(service.getModelVariant()).toBe('full');
    expect(mockCreateFromOptions.mock.calls[1][1].baseOptions.modelAssetPath).toContain(
      'pose_landmarker_full',
    );

    service.dispose();
  });
});
