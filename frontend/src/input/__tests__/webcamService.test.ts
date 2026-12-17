import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebcamService, classifyCameraError } from '../webcamService';

function createMockStream(label = 'Mock Webcam'): {
  stream: MediaStream;
  track: MediaStreamTrack & { triggerEnded: () => void };
} {
  const listeners = new Map<string, Set<() => void>>();
  const track = {
    kind: 'video',
    label,
    stop: vi.fn(),
    getSettings: () => ({ width: 1280, height: 720 }),
    addEventListener: (event: string, cb: () => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(cb);
    },
    removeEventListener: (event: string, cb: () => void) => {
      listeners.get(event)?.delete(cb);
    },
    triggerEnded: () => {
      listeners.get('ended')?.forEach((cb) => cb());
    },
  } as unknown as MediaStreamTrack & { triggerEnded: () => void };

  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;

  return { stream, track };
}

function createMockVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  Object.defineProperty(video, 'videoWidth', { value: 1280, configurable: true });
  Object.defineProperty(video, 'videoHeight', { value: 720, configurable: true });
  video.play = vi.fn().mockResolvedValue(undefined);
  video.pause = vi.fn();
  return video;
}

describe('classifyCameraError', () => {
  it('classifies permission denial errors', () => {
    const err = classifyCameraError(new DOMException('Denied', 'NotAllowedError'));
    expect(err.code).toBe('PERMISSION_DENIED');
  });

  it('classifies missing device errors', () => {
    const err = classifyCameraError(new DOMException('No device', 'NotFoundError'));
    expect(err.code).toBe('DEVICE_NOT_FOUND');
  });

  it('classifies device-in-use errors', () => {
    const err = classifyCameraError(new DOMException('Busy', 'NotReadableError'));
    expect(err.code).toBe('DEVICE_IN_USE');
  });
});

describe('WebcamService', () => {
  const originalMediaDevices = navigator.mediaDevices;

  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: originalMediaDevices,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  it('starts webcam at ideal resolution and cleans up tracks on stop()', async () => {
    const { stream, track } = createMockStream('Integrated Camera');
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    });

    const service = new WebcamService();
    const video = createMockVideo();

    const result = await service.start(video);
    expect(result.resolution).toEqual({ width: 1280, height: 720 });
    expect(result.deviceLabel).toBe('Integrated Camera');
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    service.stop();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(video.srcObject).toBeNull();
    expect(service.getStream()).toBeNull();
  });

  it('falls back to 640x480 when primary constraints fail with OverconstrainedError', async () => {
    const { stream } = createMockStream('VGA Camera');
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('Too high', 'OverconstrainedError'))
      .mockResolvedValueOnce(stream);

    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    });

    const service = new WebcamService();
    const video = createMockVideo();
    await service.start(video);

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[1][0]).toEqual({
      audio: false,
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        facingMode: 'user',
      },
    });
    service.stop();
  });

  it('notifies onDisconnected when active video track ends', async () => {
    const { stream, track } = createMockStream();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
      configurable: true,
    });

    const onDisconnected = vi.fn();
    const service = new WebcamService();
    const video = createMockVideo();
    await service.start(video, { onDisconnected });

    track.triggerEnded();
    expect(onDisconnected).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'STREAM_DISCONNECTED' }),
    );
    expect(service.getStream()).toBeNull();
  });

  it('throws UNSUPPORTED_BROWSER when navigator.mediaDevices is missing', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: undefined,
      configurable: true,
    });

    const service = new WebcamService();
    const video = createMockVideo();

    await expect(service.start(video)).rejects.toMatchObject({
      code: 'UNSUPPORTED_BROWSER',
    });
  });
});

