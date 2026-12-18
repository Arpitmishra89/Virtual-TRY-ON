import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockForVisionTasks,
  mockCreateFromOptions,
  mockSegmentForVideo,
  mockClose,
} = vi.hoisted(() => ({
  mockForVisionTasks: vi.fn(),
  mockCreateFromOptions: vi.fn(),
  mockSegmentForVideo: vi.fn(),
  mockClose: vi.fn(),
}));

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: {
    forVisionTasks: mockForVisionTasks,
  },
  ImageSegmenter: {
    createFromOptions: mockCreateFromOptions,
  },
}));

import { SegmenterService, isIosSafariBrowser } from '../segmenterService';

function createMockMask(width: number, height: number, value: number) {
  const arr = new Float32Array(width * height).fill(value);
  return {
    width,
    height,
    getAsFloat32Array: () => arr,
  };
}

function createMockVideo(currentTime = 0.2): HTMLVideoElement {
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
  Object.defineProperty(video, 'videoWidth', { value: 1280, configurable: true });
  Object.defineProperty(video, 'videoHeight', { value: 720, configurable: true });
  Object.defineProperty(video, 'currentTime', { value: currentTime, writable: true, configurable: true });
  return video;
}

describe('isIosSafariBrowser', () => {
  it('detects iPhone/iPad Safari and excludes Chrome/Firefox on iOS and desktop browsers', () => {
    const iphoneSafari =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
    const iphoneChrome =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.0.0 Mobile/15E148 Safari/604.1';
    const desktopChrome =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

    expect(isIosSafariBrowser(iphoneSafari, 5)).toBe(true);
    expect(isIosSafariBrowser(iphoneChrome, 5)).toBe(false);
    expect(isIosSafariBrowser(desktopChrome, 0)).toBe(false);
  });
});

describe('SegmenterService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockForVisionTasks.mockResolvedValue({ wasmLoaderPath: 'mock' });
    mockCreateFromOptions.mockResolvedValue({
      segmentForVideo: mockSegmentForVideo,
      close: mockClose,
    });
  });

  it('throttles inference by frameStride, packs RGBA channels, and closes result', async () => {
    const resultClose = vi.fn();
    mockSegmentForVideo.mockReturnValue({
      confidenceMasks: [
        createMockMask(4, 4, 0),
        createMockMask(4, 4, 0.8), // hair -> R
        createMockMask(4, 4, 0.5), // body-skin -> G
        createMockMask(4, 4, 0.2), // face-skin -> B
        createMockMask(4, 4, 1.0), // clothes -> A
      ],
      close: resultClose,
    });

    const service = new SegmenterService({ frameStride: 2 });
    const initRes = await service.init('GPU');
    expect(initRes.delegate).toBe('GPU');

    const video = createMockVideo(0.1);
    const frame1 = service.segmentFrame(video, 100);
    expect(frame1.skipped).toBe(false);
    expect(frame1.width).toBe(4);
    expect(frame1.height).toBe(4);
    expect(frame1.rgbaData[0]).toBe(204); // 0.8 * 255
    expect(frame1.rgbaData[1]).toBe(128); // 0.5 * 255
    expect(frame1.rgbaData[2]).toBe(51);  // 0.2 * 255
    expect(frame1.rgbaData[3]).toBe(255); // 1.0 * 255
    expect(resultClose).toHaveBeenCalledTimes(1);

    // Same video time -> skipped
    expect(service.segmentFrame(video, 116).skipped).toBe(true);

    // Frame 2 (stride=2) -> skipped
    Object.defineProperty(video, 'currentTime', { value: 0.2, configurable: true });
    expect(service.segmentFrame(video, 133).skipped).toBe(true);

    // Frame 3 -> processed
    Object.defineProperty(video, 'currentTime', { value: 0.3, configurable: true });
    expect(service.segmentFrame(video, 166).skipped).toBe(false);
    expect(mockSegmentForVideo).toHaveBeenCalledTimes(2);

    service.dispose();
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it('falls back to CPU delegate when GPU initialization fails', async () => {
    mockCreateFromOptions
      .mockRejectedValueOnce(new Error('GPU unavailable'))
      .mockResolvedValueOnce({
        segmentForVideo: mockSegmentForVideo,
        close: mockClose,
      });

    const service = new SegmenterService();
    const res = await service.init();
    expect(res.delegate).toBe('CPU');
    expect(service.getActiveDelegate()).toBe('CPU');

    service.dispose();
  });
});

