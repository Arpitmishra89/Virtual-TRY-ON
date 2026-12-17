import * as THREE from 'three';
import {
  buildProceduralGarment,
  disposeGarmentGroup,
  setGarmentWireframe,
  type ProceduralGarmentResult,
} from '../geometry/garmentBuilder';
import {
  computeCameraFrustumAtPlane,
  createMappedLandmarkBuffer,
  createTrackedKeypointsBuffer,
  mapPoseLandmarksToScene,
  updateTrackedKeypointsStatus,
} from '../tracking/landmarkMapper';
import { PoseLandmarkSmoother } from '../tracking/oneEuroFilter';
import type {
  GarmentMetrics,
  GarmentTemplateId,
  MappedLandmark,
  OneEuroFilterParams,
  PoseError,
  PoseMetrics,
  PoseStatus,
  RendererMetrics,
  TrackedKeypointStatus,
} from '../types/ar';
import { POSE_LANDMARK_COUNT } from '../vision/config';
import type { PoseService } from '../vision/poseService';
import {
  computeGarmentPlacement,
  createGarmentPlacementResult,
  type GarmentPlacementResult,
} from './garmentPlacement';
import { LandmarkOverlay } from './landmarkOverlay';

export const RENDERER_MAX_DPR = 1.5;
const METRICS_THROTTLE_MS = 250;
const CAMERA_FOV_DEG = 45;
const CAMERA_Z = 4;

export interface TelemetrySnapshot {
  renderer: RendererMetrics;
  pose: PoseMetrics;
  garment: GarmentMetrics;
}

export interface TryOnRendererOptions {
  canvas: HTMLCanvasElement;
  container: HTMLElement;
  mirrored?: boolean;
  showLandmarks?: boolean;
  showCalibrationCube?: boolean;
  templateId?: GarmentTemplateId;
  showGarment?: boolean;
  garmentWireframe?: boolean;
  filterParams?: Partial<OneEuroFilterParams>;
  poseService?: PoseService | null;
  onTelemetry?: (snapshot: TelemetrySnapshot) => void;
  onPoseError?: (error: PoseError) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

export function computeClampedDpr(devicePixelRatio: number | undefined): number {
  const safeDpr = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(safeDpr, RENDERER_MAX_DPR);
}

/**
 * Rendering Layer orchestrator for Phases 0-1:
 * - Transparent Three.js WebGLRenderer synchronized via ResizeObserver
 * - Optional Phase 0 calibration cube
 * - Phase 1 33-point Pose LandmarkOverlay driven by PoseService + LandmarkMapper
 * - Independent rendering and pose inference scheduling (zero per-frame React state updates)
 */
export class TryOnRenderer {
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

  private readonly landmarkOverlay: LandmarkOverlay;
  private readonly mappedLandmarks: MappedLandmark[];
  private readonly smoothedLandmarks: MappedLandmark[];
  private readonly trackedKeypoints: TrackedKeypointStatus[];
  private readonly landmarkSmoother: PoseLandmarkSmoother;

  private readonly garmentAnchorGroup: THREE.Group;
  private readonly garmentCache = new Map<GarmentTemplateId, ProceduralGarmentResult>();
  private readonly placementScratch: GarmentPlacementResult;
  private activeTemplateId: GarmentTemplateId;
  private activeGarment: ProceduralGarmentResult;
  private showGarment: boolean;
  private garmentWireframe: boolean;

  private readonly onTelemetry?: (snapshot: TelemetrySnapshot) => void;
  private readonly onPoseError?: (error: PoseError) => void;
  private readonly onContextLost?: () => void;
  private readonly onContextRestored?: () => void;

  private poseService: PoseService | null;
  private videoElement: HTMLVideoElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;

  private lastFrameMs = 0;
  private lastMetricsMs = 0;
  private renderFrameCounter = 0;
  private poseFrameCounter = 0;

  private currentFps = 0;
  private currentPoseFps = 0;
  private lastInferenceMs = 0;
  private hasPose = false;
  private visibleLandmarksCount = 0;
  private poseStatus: PoseStatus = 'idle';

  private width = 1;
  private height = 1;
  private dpr = 1;
  private frustumHalfWidth = 1;
  private frustumHalfHeight = 1;
  private mirrored: boolean;
  private showCalibrationCube: boolean;
  private contextLost = false;
  private disposed = false;

  constructor(options: TryOnRendererOptions) {
    this.canvas = options.canvas;
    this.container = options.container;
    this.mirrored = options.mirrored ?? true;
    this.showCalibrationCube = options.showCalibrationCube ?? false;
    this.activeTemplateId = options.templateId ?? 'crewneck';
    this.showGarment = options.showGarment ?? true;
    this.garmentWireframe = options.garmentWireframe ?? false;
    this.poseService = options.poseService ?? null;
    this.onTelemetry = options.onTelemetry;
    this.onPoseError = options.onPoseError;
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
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, 0.1, 100);
    this.camera.position.set(0, 0, CAMERA_Z);

    this.hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.1);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xffffff, 1.6);
    this.dirLight.position.set(2.5, 3.5, 4);
    this.scene.add(this.dirLight);

    // Phase 0 calibration cube (toggleable for alignment verification)
    this.cubeGroup = new THREE.Group();
    this.cubeGroup.visible = this.showCalibrationCube;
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

    // Phase 1 33-point pose landmark overlay
    this.landmarkOverlay = new LandmarkOverlay(POSE_LANDMARK_COUNT);
    this.landmarkOverlay.setVisible(options.showLandmarks ?? true);
    this.scene.add(this.landmarkOverlay.group);

    this.mappedLandmarks = createMappedLandmarkBuffer(POSE_LANDMARK_COUNT);
    this.smoothedLandmarks = createMappedLandmarkBuffer(POSE_LANDMARK_COUNT);
    this.trackedKeypoints = createTrackedKeypointsBuffer();
    this.landmarkSmoother = new PoseLandmarkSmoother(options.filterParams);
    this.placementScratch = createGarmentPlacementResult();

    // Phase 2 procedural garment anchor group
    this.garmentAnchorGroup = new THREE.Group();
    this.garmentAnchorGroup.name = 'GarmentAnchor';
    this.garmentAnchorGroup.visible = false;
    this.scene.add(this.garmentAnchorGroup);

    this.activeGarment = this.getOrCreateGarment(this.activeTemplateId);
    this.activeGarment.group.visible = true;
    setGarmentWireframe(this.activeGarment.group, this.garmentWireframe);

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
    this.renderFrameCounter = 0;
    this.poseFrameCounter = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public setVideoElement(video: HTMLVideoElement | null): void {
    this.videoElement = video;
    this.poseService?.resetFrameTracking();
    if (!video) {
      this.clearPoseOverlay();
    }
  }

  public setPoseService(poseService: PoseService | null): void {
    this.poseService = poseService;
  }

  public setPoseStatus(status: PoseStatus): void {
    this.poseStatus = status;
    this.emitTelemetry();
  }

  public setMirrored(mirrored: boolean): void {
    if (this.mirrored !== mirrored) {
      this.mirrored = mirrored;
      this.landmarkSmoother.reset();
    }
  }

  public isMirrored(): boolean {
    return this.mirrored;
  }

  public setShowLandmarks(visible: boolean): void {
    this.landmarkOverlay.setVisible(visible);
  }

  public setShowCalibrationCube(visible: boolean): void {
    this.showCalibrationCube = visible;
    this.cubeGroup.visible = visible;
  }

  public setTemplate(templateId: GarmentTemplateId): void {
    if (this.disposed || this.activeTemplateId === templateId) {
      return;
    }
    this.activeGarment.group.visible = false;
    this.activeTemplateId = templateId;
    this.activeGarment = this.getOrCreateGarment(templateId);
    this.activeGarment.group.visible = true;
    setGarmentWireframe(this.activeGarment.group, this.garmentWireframe);

    if (this.placementScratch.anchored) {
      this.applyGarmentPlacement();
    }
    this.emitTelemetry();
  }

  public setShowGarment(visible: boolean): void {
    this.showGarment = visible;
    this.garmentAnchorGroup.visible = visible && this.placementScratch.anchored;
    this.emitTelemetry();
  }

  public setGarmentWireframe(wireframe: boolean): void {
    this.garmentWireframe = wireframe;
    setGarmentWireframe(this.activeGarment.group, wireframe);
  }

  public setFilterParams(params: Partial<OneEuroFilterParams>): void {
    this.landmarkSmoother.updateParams(params);
  }

  public clearPoseOverlay(): void {
    this.hasPose = false;
    this.visibleLandmarksCount = 0;
    this.currentPoseFps = 0;
    this.lastInferenceMs = 0;
    this.poseFrameCounter = 0;
    this.placementScratch.visible = false;
    this.placementScratch.anchored = false;
    this.placementScratch.hipFallbackActive = false;
    this.placementScratch.shoulderWidthScene = 0;
    this.garmentAnchorGroup.visible = false;
    this.landmarkSmoother.reset();

    for (let i = 0; i < this.trackedKeypoints.length; i += 1) {
      this.trackedKeypoints[i].visible = false;
      this.trackedKeypoints[i].visibility = 0;
    }
    this.landmarkOverlay.clear();
    this.emitTelemetry();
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

    const aspect = safeWidth / safeHeight;
    const frustum = computeCameraFrustumAtPlane(CAMERA_FOV_DEG, aspect, CAMERA_Z, 0);
    this.frustumHalfWidth = frustum.halfWidth;
    this.frustumHalfHeight = frustum.halfHeight;

    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(safeWidth, safeHeight, false);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.emitTelemetry();
  }

  public resizeToContainer(): void {
    const rect = this.container.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.resize(rect.width, rect.height);
    }
  }

  public getTelemetrySnapshot(): TelemetrySnapshot {
    return {
      renderer: {
        fps: this.currentFps,
        width: this.width,
        height: this.height,
        dpr: this.dpr,
        contextLost: this.contextLost,
      },
      pose: {
        status: this.poseStatus,
        delegate: this.poseService?.getActiveDelegate() ?? null,
        poseFps: this.currentPoseFps,
        inferenceMs: this.lastInferenceMs,
        hasPose: this.hasPose,
        visibleLandmarksCount: this.visibleLandmarksCount,
        trackedKeypoints: this.trackedKeypoints.map((item) => ({ ...item })),
      },
      garment: {
        templateId: this.activeTemplateId,
        visible: this.garmentAnchorGroup.visible,
        anchored: this.placementScratch.anchored,
        hipFallbackActive: this.placementScratch.hipFallbackActive,
        shoulderWidthScene: Number(this.placementScratch.shoulderWidthScene.toFixed(3)),
      },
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

    for (const cached of this.garmentCache.values()) {
      disposeGarmentGroup(cached.group);
    }
    this.garmentCache.clear();

    this.landmarkOverlay.dispose();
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

    if (this.showCalibrationCube) {
      const mirrorSign = this.mirrored ? -1 : 1;
      this.cubeGroup.rotation.y += dtSec * 0.95 * mirrorSign;
      this.cubeGroup.rotation.x += dtSec * 0.55;
    }

    this.runPoseStep(nowMs);
    this.renderer.render(this.scene, this.camera);

    this.renderFrameCounter += 1;
    const elapsed = nowMs - this.lastMetricsMs;
    if (elapsed >= METRICS_THROTTLE_MS) {
      this.currentFps = Math.round((this.renderFrameCounter * 1000) / elapsed);
      this.currentPoseFps = Math.round((this.poseFrameCounter * 1000) / elapsed);
      this.renderFrameCounter = 0;
      this.poseFrameCounter = 0;
      this.lastMetricsMs = nowMs;
      this.emitTelemetry();
    }
  }

  private runPoseStep(nowMs: number): void {
    if (!this.videoElement || !this.poseService || !this.poseService.isReady()) {
      return;
    }

    try {
      const detection = this.poseService.detectFrame(this.videoElement, nowMs);
      if (detection.skipped) {
        return;
      }

      this.poseFrameCounter += 1;
      this.lastInferenceMs = Number(detection.inferenceMs.toFixed(1));

      if (detection.landmarks.length === 0) {
        this.hasPose = false;
        this.visibleLandmarksCount = 0;
        this.placementScratch.visible = false;
        this.placementScratch.anchored = false;
        this.garmentAnchorGroup.visible = false;
        this.landmarkSmoother.reset();
        for (let i = 0; i < this.trackedKeypoints.length; i += 1) {
          this.trackedKeypoints[i].visible = false;
          this.trackedKeypoints[i].visibility = 0;
        }
        this.landmarkOverlay.clear();
        return;
      }

      this.hasPose = true;
      this.visibleLandmarksCount = mapPoseLandmarksToScene(
        detection.landmarks,
        {
          mirrored: this.mirrored,
          frustumHalfWidth: this.frustumHalfWidth,
          frustumHalfHeight: this.frustumHalfHeight,
          planeZ: 0,
        },
        this.mappedLandmarks,
      );
      this.landmarkSmoother.smooth(this.mappedLandmarks, nowMs, this.smoothedLandmarks);
      updateTrackedKeypointsStatus(this.smoothedLandmarks, this.trackedKeypoints);
      this.landmarkOverlay.update(this.smoothedLandmarks);
      this.applyGarmentPlacement();
    } catch (err) {
      const poseErr: PoseError =
        typeof err === 'object' && err !== null && 'code' in err && 'message' in err
          ? (err as PoseError)
          : {
              code: 'INFERENCE_FAILED',
              message: 'Pose detection failed on current video frame.',
              details: err instanceof Error ? err.message : String(err),
            };
      this.poseStatus = 'error';
      this.onPoseError?.(poseErr);
    }
  }

  private getOrCreateGarment(templateId: GarmentTemplateId): ProceduralGarmentResult {
    const existing = this.garmentCache.get(templateId);
    if (existing) {
      return existing;
    }
    const built = buildProceduralGarment(templateId);
    built.group.visible = false;
    this.garmentAnchorGroup.add(built.group);
    this.garmentCache.set(templateId, built);
    return built;
  }

  private applyGarmentPlacement(): void {
    computeGarmentPlacement(
      this.smoothedLandmarks,
      this.activeGarment.spec,
      this.placementScratch,
    );

    if (!this.placementScratch.visible || !this.showGarment) {
      this.garmentAnchorGroup.visible = false;
      return;
    }

    this.garmentAnchorGroup.visible = true;
    this.garmentAnchorGroup.position.set(
      this.placementScratch.position.x,
      this.placementScratch.position.y,
      this.placementScratch.position.z,
    );
    this.garmentAnchorGroup.rotation.set(0, 0, this.placementScratch.rotationZ);
    this.garmentAnchorGroup.scale.set(
      this.placementScratch.scale.x,
      this.placementScratch.scale.y,
      this.placementScratch.scale.z,
    );
  }

  private emitTelemetry(): void {
    this.onTelemetry?.(this.getTelemetrySnapshot());
  }

  private handleContextLost(event: Event): void {
    event.preventDefault();
    this.contextLost = true;
    this.emitTelemetry();
    this.onContextLost?.();
  }

  private handleContextRestored(): void {
    this.contextLost = false;
    this.lastFrameMs = performance.now();
    this.emitTelemetry();
    this.onContextRestored?.();
  }

  private handleVisibilityChange(): void {
    if (document.visibilityState === 'visible') {
      this.lastFrameMs = performance.now();
    }
  }
}

