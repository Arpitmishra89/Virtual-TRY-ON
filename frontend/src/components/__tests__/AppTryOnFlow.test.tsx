import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockDetectForVideo = vi.fn();
const mockPoseClose = vi.fn();
const mockCreateFromOptions = vi.fn();
const mockForVisionTasks = vi.fn();

const mockRendererDispose = vi.fn();
const mockRendererSetSize = vi.fn();
const mockRendererSetPixelRatio = vi.fn();
const mockRendererSetClearColor = vi.fn();
const mockRendererSetRenderTarget = vi.fn();
const mockRendererClear = vi.fn();
const mockRendererRender = vi.fn();

const renderedAnchorStates: boolean[] = [];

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
      render: vi.fn((scene: import('three').Scene) => {
        mockRendererRender(scene);
        const anchor = scene.getObjectByName('GarmentAnchor');
        if (anchor) {
          renderedAnchorStates.push(anchor.visible);
        }
      }),
      dispose: mockRendererDispose,
      autoClear: true,
      toneMapping: actual.NoToneMapping,
      toneMappingExposure: 1,
    })),
  };
});

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: {
    forVisionTasks: (...args: unknown[]) => mockForVisionTasks(...args),
  },
  PoseLandmarker: {
    POSE_CONNECTIONS: [
      { start: 11, end: 12 },
      { start: 11, end: 13 },
      { start: 13, end: 15 },
    ],
    createFromOptions: (...args: unknown[]) => mockCreateFromOptions(...args),
  },
  ImageSegmenter: {
    createFromOptions: vi.fn().mockRejectedValue(new Error('seg disabled in unit flow')),
  },
}));

import App from '../../App';

function makeUpperBodyLandmarks() {
  const lm = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 0.99,
  }));
  lm[0] = { x: 0.5, y: 0.25, z: -0.05, visibility: 0.99 };
  lm[11] = { x: 0.62, y: 0.44, z: 0, visibility: 0.99 };
  lm[12] = { x: 0.38, y: 0.44, z: 0, visibility: 0.99 };
  lm[13] = { x: 0.68, y: 0.62, z: -0.02, visibility: 0.99 };
  lm[14] = { x: 0.32, y: 0.62, z: -0.02, visibility: 0.99 };
  lm[15] = { x: 0.70, y: 0.78, z: -0.05, visibility: 0.99 };
  lm[16] = { x: 0.30, y: 0.78, z: -0.05, visibility: 0.99 };
  lm[23] = { x: 0.58, y: 0.76, z: 0, visibility: 0.99 };
  lm[24] = { x: 0.42, y: 0.76, z: 0, visibility: 0.99 };
  return {
    landmarks: [lm],
    worldLandmarks: [lm.map((p) => ({ x: p.x - 0.5, y: p.y - 0.5, z: p.z, visibility: p.visibility }))],
  };
}

describe('App + TryOnViewport StrictMode integration flow', () => {
  let rafQueue: Array<FrameRequestCallback> = [];
  let host: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    renderedAnchorStates.length = 0;
    rafQueue = [];
    host = document.createElement('div');
    document.body.appendChild(host);

    mockForVisionTasks.mockResolvedValue({ wasm: 'ok' });
    mockCreateFromOptions.mockResolvedValue({
      detectForVideo: mockDetectForVideo,
      close: mockPoseClose,
    });
    mockDetectForVideo.mockImplementation(() => makeUpperBodyLandmarks());

    vi.stubGlobal(
      'ResizeObserver',
      vi.fn().mockImplementation(() => ({
        observe: vi.fn(),
        disconnect: vi.fn(),
      })),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('', { status: 404, headers: { 'content-type': 'text/plain' } })),
    );

    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const fakeTrack = {
      readyState: 'live',
      stop: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getSettings: () => ({ width: 1280, height: 720 }),
    };
    const fakeStream = {
      getTracks: () => [fakeTrack],
      getVideoTracks: () => [fakeTrack],
    };

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
      },
    });

    Object.defineProperty(HTMLMediaElement.prototype, 'play', {
      configurable: true,
      value: vi.fn().mockResolvedValue(undefined),
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(HTMLVideoElement.prototype, 'readyState', {
      configurable: true,
      get: () => 4,
    });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', {
      configurable: true,
      get: () => 1280,
    });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', {
      configurable: true,
      get: () => 720,
    });

    let currentVideoTime = 0;
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      configurable: true,
      get: () => {
        currentVideoTime += 0.033;
        return currentVideoTime;
      },
    });
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('starts camera under StrictMode, detects poses without recreating renderer, and makes GarmentAnchor visible', async () => {
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <StrictMode>
          <App />
        </StrictMode>,
      );
    });

    const startBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Start Camera'),
    );
    expect(startBtn).toBeDefined();

    await act(async () => {
      startBtn!.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Allow pose initialization promises to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    // Pump 15 RAF frames starting after performance.now() so 250ms telemetry throttle triggers
    const baseNow = performance.now();
    for (let f = 1; f <= 15; f += 1) {
      await act(async () => {
        const cb = rafQueue.shift();
        if (cb) cb(baseNow + f * 35);
      });
    }

    expect(mockDetectForVideo).toHaveBeenCalled();
    expect(renderedAnchorStates.some((visible) => visible === true)).toBe(true);
    // StrictMode runs 2 initial mounts (1 dispose), never an extra dispose on camera/telemetry updates
    expect(mockRendererDispose).toHaveBeenCalledTimes(1);
    // Ensure telemetry banner shows non-zero Render FPS & Anchored state
    expect(host.textContent).toContain('Shirt: Anchored');
  });
});
