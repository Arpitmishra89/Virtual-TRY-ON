import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockRendererDispose = vi.fn();
const mockRendererSetSize = vi.fn();
const mockRendererSetPixelRatio = vi.fn();
const mockRendererSetClearColor = vi.fn();
const mockRendererRender = vi.fn();

vi.mock('three', async () => {
  const actual = await vi.importActual<typeof import('three')>('three');
  return {
    ...actual,
    WebGLRenderer: vi.fn().mockImplementation(() => ({
      setClearColor: mockRendererSetClearColor,
      setPixelRatio: mockRendererSetPixelRatio,
      setSize: mockRendererSetSize,
      render: mockRendererRender,
      dispose: mockRendererDispose,
    })),
  };
});

import * as THREE from 'three';
import { Phase0Renderer, RENDERER_MAX_DPR, computeClampedDpr } from '../phase0Renderer';

describe('computeClampedDpr', () => {
  it('caps DPR at RENDERER_MAX_DPR (1.5)', () => {
    expect(computeClampedDpr(3)).toBe(RENDERER_MAX_DPR);
    expect(computeClampedDpr(1.25)).toBe(1.25);
    expect(computeClampedDpr(undefined)).toBe(1);
    expect(computeClampedDpr(0)).toBe(1);
  });
});

describe('Phase0Renderer', () => {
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
    const matDisposeSpy = vi.spyOn(THREE.MeshStandardMaterial.prototype, 'dispose');

    const renderer = new Phase0Renderer({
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
    expect(renderer.getMetrics()).toMatchObject({ width: 640, height: 360 });

    renderer.dispose();
    expect(renderer.isDisposed()).toBe(true);
    expect(cancelRafSpy).toHaveBeenCalledWith(42);
    expect(disconnectMock).toHaveBeenCalledTimes(1);
    expect(boxDisposeSpy).toHaveBeenCalledTimes(1);
    expect(matDisposeSpy).toHaveBeenCalledTimes(1);
    expect(mockRendererDispose).toHaveBeenCalledTimes(1);
  });

  it('handles webglcontextlost and webglcontextrestored events', () => {
    const container = document.createElement('div');
    const canvas = document.createElement('canvas');
    const onContextLost = vi.fn();
    const onContextRestored = vi.fn();

    const renderer = new Phase0Renderer({
      canvas,
      container,
      onContextLost,
      onContextRestored,
    });

    const lostEvent = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lostEvent);
    expect(lostEvent.defaultPrevented).toBe(true);
    expect(onContextLost).toHaveBeenCalledTimes(1);
    expect(renderer.getMetrics().contextLost).toBe(true);

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(onContextRestored).toHaveBeenCalledTimes(1);
    expect(renderer.getMetrics().contextLost).toBe(false);

    renderer.dispose();
  });
});
