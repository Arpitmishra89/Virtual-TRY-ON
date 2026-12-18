import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { ForegroundCompositor } from '../foregroundCompositor';

describe('ForegroundCompositor', () => {
  it('seeds 3-frame temporal ring buffer on first frame and advances slots cleanly', () => {
    const compositor = new ForegroundCompositor(640, 360, 4);
    const frame = new Uint8Array(4 * 4 * 4).fill(200);

    compositor.pushMaskFrame(frame, 4, 4);
    expect(compositor.getUniformSnapshot()).toMatchObject({
      hasMaskData: true,
      ringIndex: 1,
    });

    compositor.pushMaskFrame(frame, 4, 4);
    expect(compositor.getUniformSnapshot().ringIndex).toBe(2);

    compositor.pushMaskFrame(frame, 4, 4);
    expect(compositor.getUniformSnapshot().ringIndex).toBe(0);

    compositor.clearMask();
    expect(compositor.getUniformSnapshot()).toMatchObject({
      hasMaskData: false,
      ringIndex: 0,
    });

    compositor.dispose();
  });

  it('updates render target size, shader uniforms, and disposes GPU resources', () => {
    const compositor = new ForegroundCompositor(320, 180, 4);
    compositor.resize(1280, 720);
    expect(compositor.getRenderTarget().width).toBe(1280);
    expect(compositor.getRenderTarget().height).toBe(720);

    const mockRenderer = {
      setRenderTarget: vi.fn(),
      render: vi.fn(),
    } as unknown as THREE.WebGLRenderer;

    compositor.pushMaskFrame(new Uint8Array(4 * 4 * 4).fill(128), 4, 4);
    compositor.renderComposite(mockRenderer, {
      mirrored: true,
      maskEnabled: true,
      debugMask: true,
    });

    expect(compositor.getUniformSnapshot()).toMatchObject({
      mirror: 1,
      maskStrength: 1,
      debugMask: 1,
    });
    expect((mockRenderer.setRenderTarget as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(null);
    expect((mockRenderer.render as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1);

    const rtSpy = vi.spyOn(THREE.WebGLRenderTarget.prototype, 'dispose');
    const texSpy = vi.spyOn(THREE.DataTexture.prototype, 'dispose');
    const matSpy = vi.spyOn(THREE.ShaderMaterial.prototype, 'dispose');
    const geomSpy = vi.spyOn(THREE.PlaneGeometry.prototype, 'dispose');

    compositor.dispose();

    expect(rtSpy).toHaveBeenCalledTimes(1);
    expect(texSpy).toHaveBeenCalledTimes(3);
    expect(matSpy).toHaveBeenCalledTimes(1);
    expect(geomSpy).toHaveBeenCalledTimes(1);
  });
});

