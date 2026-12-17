import * as THREE from 'three';
import type { RendererMetrics } from '../types/ar';

export const RENDERER_MAX_DPR = 1.5;
const METRICS_THROTTLE_MS = 250;

export interface Phase0RendererOptions {
  canvas: HTMLCanvasElement;
  container: HTMLElement;
  mirrored?: boolean;
  onMetrics?: (metrics: RendererMetrics) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

/**
 * Compute clamped device pixel ratio capped at RENDERER_MAX_DPR.
 */
export function computeClampedDpr(devicePixelRatio: number | undefined): number {
  const safeDpr = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(safeDpr, RENDERER_MAX_DPR);
}

/**
 * Phase 0 Three.js Rendering Layer:
 * Manages a transparent WebGLRenderer overlay, responsive ResizeObserver sizing,
 * rotating cube validation mesh, WebGL context loss recovery, and complete disposal.
 */
export class Phase0Renderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly cubeGroup: THREE.Group;
  private readonly boxGeometry: THREE.BoxGeometry;
  private readonly boxMaterial: THREE.MeshStandardMaterial;
  private readonly edgesGeometry: THREE.EdgesGeometry;
  private readonly edgesMaterial: THREE.LineBasicMaterial;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly dirLight: THREE.DirectionalLight;

  private readonly onMetrics?: (metrics: RendererMetrics) => void;
  private readonly onContextLost?: () => void;
  private readonly onContextRestored?: () => void;

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private frameCounter = 0;
  private lastMetricsMs = 0;
  private currentFps = 0;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private mirrored: boolean;
  private contextLost = false;
  private disposed = false;

  constructor(options: Phase0RendererOptions) {
    this.canvas = options.canvas;
    this.container = options.container;
    this.mirrored = options.mirrored ?? true;
    this.onMetrics = options.onMetrics;
    this.onContextLost = options.onContextLost;
    this.onContextRestored = options.onContextRestored;

    this.dpr = computeClampedDpr(window.devicePixelRatio);
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(this.dpr);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    this.camera.position.set(0, 0, 4);

    this.hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.1);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xffffff, 1.6);
    this.dirLight.position.set(2.5, 3.5, 4);
    this.scene.add(this.dirLight);

    // Phase 0 calibration cube verifying transparent Three.js overlay & depth
    this.cubeGroup = new THREE.Group();
    this.boxGeometry = new THREE.BoxGeometry(0.95, 0.95, 0.95);
    this.boxMaterial = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.35,
      metalness: 0.15,
      transparent: true,
      opacity: 0.85,
    });
    const cubeMesh = new THREE.Mesh(this.boxGeometry, this.boxMaterial);

    this.edgesGeometry = new THREE.EdgesGeometry(this.boxGeometry);
    this.edgesMaterial = new THREE.LineBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.95,
    });
    const wireframe = new THREE.LineSegments(this.edgesGeometry, this.edgesMaterial);

    this.cubeGroup.add(cubeMesh);
    this.cubeGroup.add(wireframe);
    this.scene.add(this.cubeGroup);

    this.handleContextLost = this.handleContextLost.bind(this);
    this.handleContextRestored = this.handleContextRestored.bind(this);
    this.handleVisibilityChange = this.handleVisibilityChange.bind(this);
    this.tick = this.tick.bind(this);

    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    this.resizeToContainer();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.resizeToContainer();
      });
      this.resizeObserver.observe(this.container);
    }
  }

  public start(): void {
    if (this.disposed || this.rafId !== null) {
      return;
    }
    this.lastFrameMs = performance.now();
    this.lastMetricsMs = this.lastFrameMs;
    this.frameCounter = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public setMirrored(mirrored: boolean): void {
    this.mirrored = mirrored;
  }

  public isMirrored(): boolean {
    return this.mirrored;
  }

  public resize(width: number, height: number): void {
    if (this.disposed) {
      return;
    }
    const safeWidth = Math.max(1, Math.round(width));
    const safeHeight = Math.max(1, Math.round(height));
    if (safeWidth === this.width && safeHeight === this.height) {
      return;
    }
    this.width = safeWidth;
    this.height = safeHeight;
    this.dpr = computeClampedDpr(window.devicePixelRatio);

    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(safeWidth, safeHeight, false);
    this.camera.aspect = safeWidth / safeHeight;
    this.camera.updateProjectionMatrix();
    this.emitMetrics();
  }

  public resizeToContainer(): void {
    const rect = this.container.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.resize(rect.width, rect.height);
    }
  }

  public getMetrics(): RendererMetrics {
    return {
      fps: this.currentFps,
      width: this.width,
      height: this.height,
      dpr: this.dpr,
      contextLost: this.contextLost,
    };
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stop();

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    this.boxGeometry.dispose();
    this.boxMaterial.dispose();
    this.edgesGeometry.dispose();
    this.edgesMaterial.dispose();
    this.hemiLight.dispose();
    this.dirLight.dispose();
    this.renderer.dispose();
  }

  private tick(nowMs: number): void {
    if (this.disposed) {
      return;
    }
    this.rafId = requestAnimationFrame(this.tick);

    if (this.contextLost || document.visibilityState === 'hidden') {
      this.lastFrameMs = nowMs;
      return;
    }

    const dtSec = Math.min((nowMs - this.lastFrameMs) / 1000, 0.1);
    this.lastFrameMs = nowMs;

    const mirrorSign = this.mirrored ? -1 : 1;
    this.cubeGroup.rotation.y += dtSec * 0.95 * mirrorSign;
    this.cubeGroup.rotation.x += dtSec * 0.55;

    this.renderer.render(this.scene, this.camera);

    this.frameCounter += 1;
    const elapsed = nowMs - this.lastMetricsMs;
    if (elapsed >= METRICS_THROTTLE_MS) {
      this.currentFps = Math.round((this.frameCounter * 1000) / elapsed);
      this.frameCounter = 0;
      this.lastMetricsMs = nowMs;
      this.emitMetrics();
    }
  }

  private emitMetrics(): void {
    this.onMetrics?.(this.getMetrics());
  }

  private handleContextLost(event: Event): void {
    event.preventDefault();
    this.contextLost = true;
    this.emitMetrics();
    this.onContextLost?.();
  }

  private handleContextRestored(): void {
    this.contextLost = false;
    this.lastFrameMs = performance.now();
    this.emitMetrics();
    this.onContextRestored?.();
  }

  private handleVisibilityChange(): void {
    if (document.visibilityState === 'visible') {
      this.lastFrameMs = performance.now();
    }
  }
}

