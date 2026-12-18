import type { Landmark } from '@mediapipe/tasks-vision';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { FittingManager } from '../fitting/fittingManager';
import {
  applyGarmentMaterialTexture,
  buildProceduralGarment,
  disposeGarmentGroup,
  setGarmentWireframe,
  type ProceduralGarmentResult,
} from '../geometry/garmentBuilder';
import { tryLoadGlbGarment } from '../geometry/glbGarmentLoader';
import {
  computeCameraFrustumAtPlane,
  createMappedLandmarkBuffer,
  createTrackedKeypointsBuffer,
  mapPoseLandmarksToScene,
  updateTrackedKeypointsStatus,
} from '../tracking/landmarkMapper';
import { PoseLandmarkSmoother } from '../tracking/oneEuroFilter';
import type {
  FitSize,
  GarmentMetrics,
  GarmentTemplateId,
  MappedLandmark,
  OcclusionMetrics,
  OneEuroFilterParams,
  PerformanceMetrics,
  PoseError,
  PoseMetrics,
  PoseStatus,
  QualityProfile,
  QualityTierMode,
  RendererMetrics,
  SegmentationMetrics,
  SegmenterStatus,
  TrackedKeypointStatus,
} from '../types/ar';
import { POSE_LANDMARK_COUNT } from '../vision/config';
import type { PoseService } from '../vision/poseService';
import type { SegmenterService } from '../vision/segmenterService';
import { QualityTierManager } from '../vision/tierManager';
import { AmbientLightEstimator } from './ambientLightEstimator';
import { ForegroundCompositor } from './foregroundCompositor';
import {
  computeGarmentPlacement,
  createGarmentPlacementResult,
  createPlacementStabilityState,
  resetPlacementStabilityState,
  type GarmentPlacementResult,
  type PlacementStabilityState,
} from './garmentPlacement';
import { LandmarkOverlay } from './landmarkOverlay';
import { OcclusionManager } from './occlusionManager';
import {
  createRigSolverState,
  resetRigSolverState,
  updateGarmentRigFromLandmarks,
  type RigSolverState,
} from './poseRigSolver';

export const RENDERER_MAX_DPR = 1.5;
const METRICS_THROTTLE_MS = 250;
const CAMERA_FOV_DEG = 45;
const CAMERA_Z = 4;
const BASE_HEMI_INTENSITY = 1.0;
const BASE_DIR_INTENSITY = 1.45;
const MAX_CUSTOM_TEXTURES = 8;

export interface TelemetrySnapshot {
  renderer: RendererMetrics;
  pose: PoseMetrics;
  garment: GarmentMetrics;
  occlusion: OcclusionMetrics;
  segmentation: SegmentationMetrics;
  performance: PerformanceMetrics;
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
  showRigSkeleton?: boolean;
  enableOcclusion?: boolean;
  visualizeOccluders?: boolean;
  enableSegmentation?: boolean;
  debugMaskPreview?: boolean;
  filterParams?: Partial<OneEuroFilterParams>;
  poseService?: PoseService | null;
  segmenterService?: SegmenterService | null;
  onTelemetry?: (snapshot: TelemetrySnapshot) => void;
  onPoseError?: (error: PoseError) => void;
  onSegmenterError?: (error: PoseError) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  onQualityTierChange?: (profile: QualityProfile) => void;
}

export function computeClampedDpr(
  devicePixelRatio: number | undefined,
  maxDpr = RENDERER_MAX_DPR,
): number {
  const safeDpr = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(safeDpr, maxDpr);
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
  private readonly overlayScene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly cubeGroup: THREE.Group;
  private readonly boxGeometry: THREE.BoxGeometry;
  private readonly boxMaterial: THREE.MeshStandardMaterial;
  private readonly edgesGeometry: THREE.EdgesGeometry;
  private readonly edgesMaterial: THREE.LineBasicMaterial;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly dirLight: THREE.DirectionalLight;
  private readonly overlayHemiLight: THREE.HemisphereLight;
  private readonly overlayDirLight: THREE.DirectionalLight;
  private readonly envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private readonly ambientLightEstimator = new AmbientLightEstimator();

  private readonly landmarkOverlay: LandmarkOverlay;
  private readonly occlusionManager: OcclusionManager;
  private readonly foregroundCompositor: ForegroundCompositor;
  private readonly mappedLandmarks: MappedLandmark[];
  private readonly smoothedLandmarks: MappedLandmark[];
  private readonly trackedKeypoints: TrackedKeypointStatus[];
  private readonly landmarkSmoother: PoseLandmarkSmoother;

  private readonly garmentAnchorGroup: THREE.Group;
  private readonly garmentCache = new Map<GarmentTemplateId, ProceduralGarmentResult>();
  private readonly uvAlignedCache = new Map<GarmentTemplateId, ProceduralGarmentResult>();
  private readonly glbCheckedTemplates = new Set<GarmentTemplateId>();
  private readonly rigHelpers = new Map<GarmentTemplateId, THREE.SkeletonHelper>();
  private readonly uvAlignedHelpers = new Map<GarmentTemplateId, THREE.SkeletonHelper>();
  private readonly customTextureCache = new Map<string, THREE.Texture>();
  private readonly textureLoader = new THREE.TextureLoader();
  private activeCustomTextureUrl: string | null = null;
  private activeCustomDominantColor: string | null = null;
  private readonly placementScratch: GarmentPlacementResult;
  private readonly placementStabilityState: PlacementStabilityState = createPlacementStabilityState();
  private readonly rigSolverState: RigSolverState = createRigSolverState();
  private readonly fittingManager: FittingManager;
  private activeTemplateId: GarmentTemplateId;
  private activeGarment: ProceduralGarmentResult;
  private showGarment: boolean;
  private garmentWireframe: boolean;
  private showRigSkeleton: boolean;
  private enableSegmentation: boolean;
  private debugMaskPreview: boolean;

  private readonly onTelemetry?: (snapshot: TelemetrySnapshot) => void;
  private readonly onPoseError?: (error: PoseError) => void;
  private readonly onSegmenterError?: (error: PoseError) => void;
  private readonly onContextLost?: () => void;
  private readonly onContextRestored?: () => void;
  private readonly onQualityTierChange?: (profile: QualityProfile) => void;
  private readonly tierManager = new QualityTierManager();

  private poseService: PoseService | null;
  private segmenterService: SegmenterService | null;
  private videoElement: HTMLVideoElement | null = null;
  private lastWorldLandmarks: Landmark[] = [];
  private lastPoseTimestampMs = 0;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;

  private lastFrameMs = 0;
  private lastMetricsMs = 0;
  private renderFrameCounter = 0;
  private poseFrameCounter = 0;
  private segFrameCounter = 0;
  private emptyPoseFrames = 0;

  private currentFps = 0;
  private currentPoseFps = 0;
  private currentSegFps = 0;
  private lastInferenceMs = 0;
  private lastSegInferenceMs = 0;
  private hasPose = false;
  private visibleLandmarksCount = 0;
  private poseStatus: PoseStatus = 'idle';
  private segmenterStatus: SegmenterStatus = 'idle';

  private width = 1;
  private height = 1;
  private maxDpr = RENDERER_MAX_DPR;
  private dpr = 1;
  private fitScaleMultiplier = 1;
  private lastDtSec = 1 / 60;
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
    this.showRigSkeleton = options.showRigSkeleton ?? false;
    this.enableSegmentation = options.enableSegmentation ?? true;
    this.debugMaskPreview = options.debugMaskPreview ?? false;
    this.poseService = options.poseService ?? null;
    this.segmenterService = options.segmenterService ?? null;
    this.onTelemetry = options.onTelemetry;
    this.onPoseError = options.onPoseError;
    this.onSegmenterError = options.onSegmenterError;
    this.onContextLost = options.onContextLost;
    this.onContextRestored = options.onContextRestored;
    this.onQualityTierChange = options.onQualityTierChange;

    const initialProfile = this.tierManager.getActiveProfile();
    this.maxDpr = initialProfile.maxDpr;
    this.dpr = computeClampedDpr(window.devicePixelRatio, this.maxDpr);
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    try {
      const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      this.envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
      this.scene.environment = this.envRenderTarget.texture;
      this.scene.environmentIntensity = 0.55;
      roomEnv.dispose();
      pmremGenerator.dispose();
    } catch {
      // Headless/mock WebGL environments without full PMREM support continue with direct lights
      this.envRenderTarget = null;
    }

    this.overlayScene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, 0.1, 100);
    this.camera.position.set(0, 0, CAMERA_Z);

    this.hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x334155, BASE_HEMI_INTENSITY);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xffffff, BASE_DIR_INTENSITY);
    this.dirLight.position.set(2.5, 3.5, 4);
    this.scene.add(this.dirLight);

    this.overlayHemiLight = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.1);
    this.overlayScene.add(this.overlayHemiLight);

    this.overlayDirLight = new THREE.DirectionalLight(0xffffff, 1.6);
    this.overlayDirLight.position.set(2.5, 3.5, 4);
    this.overlayScene.add(this.overlayDirLight);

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
    this.overlayScene.add(this.cubeGroup);

    // Phase 1 33-point pose landmark overlay
    this.landmarkOverlay = new LandmarkOverlay(POSE_LANDMARK_COUNT);
    this.landmarkOverlay.setVisible(options.showLandmarks ?? true);
    this.overlayScene.add(this.landmarkOverlay.group);

    this.foregroundCompositor = new ForegroundCompositor();

    this.mappedLandmarks = createMappedLandmarkBuffer(POSE_LANDMARK_COUNT);
    this.smoothedLandmarks = createMappedLandmarkBuffer(POSE_LANDMARK_COUNT);
    this.trackedKeypoints = createTrackedKeypointsBuffer();
    this.landmarkSmoother = new PoseLandmarkSmoother(options.filterParams);
    this.placementScratch = createGarmentPlacementResult();

    // Phase 4 depth-proxy occlusion manager (renderOrder = 0, before garment renderOrder = 1)
    this.occlusionManager = new OcclusionManager();
    this.occlusionManager.setEnabled(options.enableOcclusion ?? true);
    this.occlusionManager.setVisualizeWireframes(options.visualizeOccluders ?? false);
    this.scene.add(this.occlusionManager.group);

    // Phase 2 procedural garment anchor group
    this.garmentAnchorGroup = new THREE.Group();
    this.garmentAnchorGroup.name = 'GarmentAnchor';
    this.garmentAnchorGroup.rotation.order = 'YXZ';
    this.garmentAnchorGroup.visible = false;
    this.scene.add(this.garmentAnchorGroup);

    this.activeGarment = this.getOrCreateGarment(this.activeTemplateId);
    this.activeGarment.group.visible = true;
    setGarmentWireframe(this.activeGarment.group, this.garmentWireframe);

    this.fittingManager = new FittingManager(this.activeTemplateId);
    this.fittingManager.setMirrored(this.mirrored);
    this.fittingManager.initialize();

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
    this.segmenterService?.resetFrameTracking();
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

  public setSegmenterService(segmenterService: SegmenterService | null): void {
    this.segmenterService = segmenterService;
    if (segmenterService) {
      segmenterService.setFrameStride(this.tierManager.getActiveProfile().segmenterStride);
    }
  }

  public setQualityTierMode(mode: QualityTierMode): void {
    const profile = this.tierManager.setMode(mode);
    this.applyQualityProfile(profile);
    this.onQualityTierChange?.(profile);
    this.emitTelemetry();
  }

  public getQualityProfile(): QualityProfile {
    return this.tierManager.getActiveProfile();
  }

  public setFitSize(fitSize: FitSize): void {
    const nextMult =
      fitSize === 'slim' ? 0.93 : fitSize === 'relaxed' ? 1.08 : fitSize === 'oversized' ? 1.15 : 1.0;
    const presetChanged = this.fittingManager.getFitPreset() !== fitSize;
    if (this.fitScaleMultiplier === nextMult && !presetChanged) {
      return;
    }
    this.fitScaleMultiplier = nextMult;
    this.fittingManager.setFitPreset(fitSize);
    if (this.placementScratch.anchored) {
      this.applyGarmentPlacement();
    }
    this.emitTelemetry();
  }

  public captureSnapshotDataUrl(): string | null {
    if (
      this.disposed ||
      !this.videoElement ||
      this.videoElement.readyState < 2 ||
      this.videoElement.videoWidth <= 0 ||
      this.videoElement.videoHeight <= 0
    ) {
      return null;
    }

    const outW = this.width;
    const outH = this.height;
    if (outW <= 1 || outH <= 1) {
      return null;
    }

    const snapCanvas = document.createElement('canvas');
    snapCanvas.width = outW;
    snapCanvas.height = outH;
    const ctx = snapCanvas.getContext('2d');
    if (!ctx) {
      return null;
    }

    // Draw mirrored/unmirrored webcam frame with object-cover aspect matching stage-frame
    const vw = this.videoElement.videoWidth;
    const vh = this.videoElement.videoHeight;
    const scale = Math.max(outW / vw, outH / vh);
    const drawW = vw * scale;
    const drawH = vh * scale;
    const dx = (outW - drawW) * 0.5;
    const dy = (outH - drawH) * 0.5;

    ctx.save();
    if (this.mirrored) {
      ctx.translate(outW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(this.videoElement, dx, dy, drawW, drawH);
    ctx.restore();

    // Render fresh WebGL frame synchronously so the drawing buffer is populated right before drawImage
    this.renderScenes(performance.now());
    ctx.drawImage(this.canvas, 0, 0, outW, outH);
    return snapCanvas.toDataURL('image/png');
  }

  public setSegmenterStatus(status: SegmenterStatus): void {
    this.segmenterStatus = status;
    this.emitTelemetry();
  }

  public setEnableSegmentation(enabled: boolean): void {
    this.enableSegmentation = enabled;
    if (!enabled) {
      this.currentSegFps = 0;
      this.lastSegInferenceMs = 0;
      this.segFrameCounter = 0;
      this.foregroundCompositor.clearMask();
    }
    this.emitTelemetry();
  }

  public setDebugMaskPreview(debugMask: boolean): void {
    this.debugMaskPreview = debugMask;
  }

  public setMirrored(mirrored: boolean): void {
    if (this.mirrored !== mirrored) {
      this.mirrored = mirrored;
      this.fittingManager.setMirrored(mirrored);
      this.fittingManager.reset();
      this.landmarkSmoother.reset();
      resetPlacementStabilityState(this.placementStabilityState);
      resetRigSolverState(this.rigSolverState);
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
    this.hideActiveGarmentAndHelpers();
    this.activeTemplateId = templateId;
    this.activateResolvedGarment();
    this.fittingManager.setGarment(this.activeGarment.spec);
    if (this.activeCustomTextureUrl) {
      this.applyCurrentCustomTexture();
    } else {
      applyGarmentMaterialTexture(this.activeGarment.group, null);
    }

    if (this.placementScratch.anchored) {
      this.applyGarmentPlacement();
    }
    this.emitTelemetry();
  }

  public setCustomTexture(textureUrl: string | null, dominantColor: string | null = null): void {
    if (this.disposed) {
      return;
    }
    if (
      this.activeCustomTextureUrl === textureUrl &&
      this.activeCustomDominantColor === dominantColor
    ) {
      return;
    }

    this.activeCustomTextureUrl = textureUrl;
    this.activeCustomDominantColor = dominantColor;

    this.hideActiveGarmentAndHelpers();
    this.activateResolvedGarment();

    if (!textureUrl) {
      applyGarmentMaterialTexture(this.activeGarment.group, null);
      if (this.placementScratch.anchored) {
        this.applyGarmentPlacement();
      }
      this.emitTelemetry();
      return;
    }

    this.applyCurrentCustomTexture();
    if (this.placementScratch.anchored) {
      this.applyGarmentPlacement();
    }
    this.emitTelemetry();
  }

  public setShowGarment(visible: boolean): void {
    this.showGarment = visible;
    const isVisible = visible && this.placementScratch.anchored;
    this.garmentAnchorGroup.visible = isVisible;
    const activeHelper = this.rigHelpers.get(this.activeTemplateId);
    if (activeHelper) {
      activeHelper.visible = isVisible && this.showRigSkeleton;
    }
    this.emitTelemetry();
  }

  public setGarmentWireframe(wireframe: boolean): void {
    this.garmentWireframe = wireframe;
    setGarmentWireframe(this.activeGarment.group, wireframe);
  }

  public setShowRigSkeleton(visible: boolean): void {
    this.showRigSkeleton = visible;
    for (const helper of this.rigHelpers.values()) {
      helper.visible = false;
    }
    for (const helper of this.uvAlignedHelpers.values()) {
      helper.visible = false;
    }
    const activeHelper = this.getActiveRigHelper();
    if (activeHelper) {
      activeHelper.visible = visible && this.garmentAnchorGroup.visible;
    }
  }

  public setEnableOcclusion(enabled: boolean): void {
    this.occlusionManager.setEnabled(enabled);
    if (enabled && this.placementScratch.anchored) {
      this.occlusionManager.update(
        this.smoothedLandmarks,
        this.lastWorldLandmarks,
        this.placementScratch,
        this.activeGarment.spec,
      );
    }
    this.emitTelemetry();
  }

  public setVisualizeOccluders(visualize: boolean): void {
    this.occlusionManager.setVisualizeWireframes(visualize);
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
    this.emptyPoseFrames = 0;
    this.placementScratch.visible = false;
    this.placementScratch.anchored = false;
    this.placementScratch.hipFallbackActive = false;
    this.placementScratch.shoulderWidthScene = 0;
    this.placementScratch.rotationY = 0;
    this.lastWorldLandmarks = [];
    this.garmentAnchorGroup.visible = false;
    for (const helper of this.rigHelpers.values()) {
      helper.visible = false;
    }
    for (const helper of this.uvAlignedHelpers.values()) {
      helper.visible = false;
    }
    this.landmarkSmoother.reset();
    this.fittingManager.reset();
    resetPlacementStabilityState(this.placementStabilityState);
    resetRigSolverState(this.rigSolverState);
    this.occlusionManager.clear();
    this.foregroundCompositor.clearMask();
    this.currentSegFps = 0;
    this.lastSegInferenceMs = 0;
    this.segFrameCounter = 0;

    for (let i = 0; i < this.trackedKeypoints.length; i += 1) {
      this.trackedKeypoints[i].visible = false;
      this.trackedKeypoints[i].visibility = 0;
    }
    this.ambientLightEstimator.reset();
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
    this.dpr = computeClampedDpr(window.devicePixelRatio, this.maxDpr);

    const aspect = safeWidth / safeHeight;
    const frustum = computeCameraFrustumAtPlane(CAMERA_FOV_DEG, aspect, CAMERA_Z, 0);
    this.frustumHalfWidth = frustum.halfWidth;
    this.frustumHalfHeight = frustum.halfHeight;

    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(safeWidth, safeHeight, false);
    this.foregroundCompositor.resize(
      Math.round(safeWidth * this.dpr),
      Math.round(safeHeight * this.dpr),
    );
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
        modelVariant: this.poseService?.getModelVariant() ?? 'lite',
        delegate: this.poseService?.getActiveDelegate() ?? null,
        poseFps: this.currentPoseFps,
        inferenceMs: this.lastInferenceMs,
        hasPose: this.hasPose,
        visibleLandmarksCount: this.visibleLandmarksCount,
        trackedKeypoints: this.trackedKeypoints.map((item) => ({ ...item })),
      },
      garment: {
        templateId: this.activeTemplateId,
        fitPreset: this.fittingManager.getFitPreset(),
        fittingConfidence: Number(this.fittingManager.getCurrentResult().confidence.overall.toFixed(2)),
        visible: this.garmentAnchorGroup.visible,
        anchored: this.placementScratch.anchored,
        hipFallbackActive: this.placementScratch.hipFallbackActive,
        shoulderWidthScene: Number(this.placementScratch.shoulderWidthScene.toFixed(3)),
        yawDeg: Math.round((this.placementScratch.rotationY * 180) / Math.PI),
      },
      occlusion: this.occlusionManager.getMetrics(),
      segmentation: {
        enabled: this.enableSegmentation,
        status: this.segmenterStatus,
        delegate: this.segmenterService?.getActiveDelegate() ?? null,
        segFps: this.currentSegFps,
        inferenceMs: this.lastSegInferenceMs,
        iosSafeguardActive: this.segmenterService?.isIosSafeguardActive() ?? false,
      },
      performance: {
        tier: this.tierManager.getActiveTier(),
        tierMode: this.tierManager.getMode(),
        avgPoseInferenceMs: this.tierManager.getAvgPoseInferenceMs(),
        maxDprApplied: this.maxDpr,
        cachedCustomTextures: this.customTextureCache.size,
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

    for (const helper of this.rigHelpers.values()) {
      helper.dispose();
    }
    this.rigHelpers.clear();

    for (const helper of this.uvAlignedHelpers.values()) {
      helper.dispose();
    }
    this.uvAlignedHelpers.clear();

    for (const cached of this.garmentCache.values()) {
      disposeGarmentGroup(cached.group);
    }
    this.garmentCache.clear();

    for (const cached of this.uvAlignedCache.values()) {
      disposeGarmentGroup(cached.group);
    }
    this.uvAlignedCache.clear();

    for (const tex of this.customTextureCache.values()) {
      tex.dispose();
    }
    this.customTextureCache.clear();

    this.foregroundCompositor.dispose();
    this.occlusionManager.dispose();
    this.fittingManager.dispose();
    this.landmarkOverlay.dispose();
    this.boxGeometry.dispose();
    this.boxMaterial.dispose();
    this.edgesGeometry.dispose();
    this.edgesMaterial.dispose();
    this.ambientLightEstimator.dispose();
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.scene.environment = null;
    }
    this.hemiLight.dispose();
    this.dirLight.dispose();
    this.overlayHemiLight.dispose();
    this.overlayDirLight.dispose();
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
    this.lastDtSec = dtSec > 0 ? dtSec : 1 / 60;
    this.lastFrameMs = nowMs;

    if (this.showCalibrationCube) {
      const mirrorSign = this.mirrored ? -1 : 1;
      this.cubeGroup.rotation.y += dtSec * 0.95 * mirrorSign;
      this.cubeGroup.rotation.x += dtSec * 0.55;
    }

    this.runPoseStep(nowMs);
    this.runSegmentationStep(nowMs);
    this.updateAmbientLighting(nowMs);
    this.renderScenes(nowMs);

    this.renderFrameCounter += 1;
    const elapsed = nowMs - this.lastMetricsMs;
    if (elapsed >= METRICS_THROTTLE_MS) {
      this.currentFps = Math.round((this.renderFrameCounter * 1000) / elapsed);
      this.currentPoseFps = Math.round((this.poseFrameCounter * 1000) / elapsed);
      this.currentSegFps = Math.round((this.segFrameCounter * 1000) / elapsed);
      this.renderFrameCounter = 0;
      this.poseFrameCounter = 0;
      this.segFrameCounter = 0;
      this.lastMetricsMs = nowMs;
      this.emitTelemetry();
    }
  }

  private updateAmbientLighting(nowMs: number): void {
    const estimate = this.ambientLightEstimator.sample(this.videoElement, nowMs);
    this.hemiLight.intensity = BASE_HEMI_INTENSITY * estimate.intensityScale;
    this.dirLight.intensity = BASE_DIR_INTENSITY * estimate.intensityScale;
    const signedDirX = this.mirrored ? -estimate.lightDirX : estimate.lightDirX;
    this.dirLight.position.set(signedDirX, estimate.lightDirY, 4);
    this.dirLight.color.setRGB(estimate.tintR, estimate.tintG, estimate.tintB);
    this.hemiLight.color.setRGB(
      0.97 * estimate.tintR,
      0.98 * estimate.tintG,
      1.0 * estimate.tintB,
    );
    if (this.envRenderTarget) {
      this.scene.environmentIntensity = estimate.environmentIntensity;
    }
  }

  private renderScenes(nowMs: number): void {
    const hasMask = this.foregroundCompositor.getUniformSnapshot().hasMaskData;
    const useCompositePass =
      (this.enableSegmentation && hasMask) ||
      this.debugMaskPreview ||
      (this.garmentAnchorGroup.visible && this.tierManager.getActiveTier() !== 'low');

    if (useCompositePass) {
      this.renderer.setRenderTarget(this.foregroundCompositor.getRenderTarget());
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      this.foregroundCompositor.renderComposite(this.renderer, {
        mirrored: this.mirrored,
        maskEnabled: this.enableSegmentation,
        debugMask: this.debugMaskPreview,
        timeSec: nowMs * 0.001,
      });
    } else {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
    }

    const activeHelper = this.getActiveRigHelper();
    const hasDebugOverlay =
      this.showCalibrationCube ||
      this.landmarkOverlay.isVisible() ||
      Boolean(activeHelper?.visible);

    if (hasDebugOverlay) {
      this.renderer.autoClear = false;
      this.renderer.render(this.overlayScene, this.camera);
      this.renderer.autoClear = true;
    }
  }

  private runSegmentationStep(nowMs: number): void {
    if (
      !this.enableSegmentation ||
      !this.videoElement ||
      !this.segmenterService ||
      !this.segmenterService.isReady() ||
      this.segmenterService.getFrameStride() === 0
    ) {
      return;
    }

    try {
      const seg = this.segmenterService.segmentFrame(this.videoElement, nowMs);
      if (seg.skipped) {
        return;
      }
      this.segFrameCounter += 1;
      this.lastSegInferenceMs = Number(seg.inferenceMs.toFixed(1));
      this.foregroundCompositor.pushMaskFrame(seg.rgbaData, seg.width, seg.height);
    } catch (err) {
      const segErr: PoseError =
        typeof err === 'object' && err !== null && 'code' in err && 'message' in err
          ? (err as PoseError)
          : {
            code: 'INFERENCE_FAILED',
            message: 'Image segmentation failed on current video frame.',
            details: err instanceof Error ? err.message : String(err),
          };
      this.segmenterStatus = 'error';
      this.onSegmenterError?.(segErr);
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

      const tierEval = this.tierManager.recordPoseSample(
        detection.inferenceMs,
        this.currentFps,
        this.poseService.getActiveDelegate(),
      );
      if (tierEval.changed) {
        this.applyQualityProfile(tierEval.profile);
        this.onQualityTierChange?.(tierEval.profile);
      }

      if (detection.landmarks.length === 0) {
        this.emptyPoseFrames += 1;
        this.hasPose = false;
        this.visibleLandmarksCount = 0;
        for (let i = 0; i < this.trackedKeypoints.length; i += 1) {
          this.trackedKeypoints[i].visible = false;
          this.trackedKeypoints[i].visibility = 0;
        }
        this.ambientLightEstimator.reset();
        this.landmarkOverlay.clear();

        // Hold calibrated shoulder baseline & rig state across brief 1-5 frame dropouts
        if (this.emptyPoseFrames >= 6) {
          this.placementScratch.visible = false;
          this.placementScratch.anchored = false;
          this.placementScratch.rotationY = 0;
          this.lastWorldLandmarks = [];
          this.garmentAnchorGroup.visible = false;
          for (const helper of this.rigHelpers.values()) {
            helper.visible = false;
          }
          for (const helper of this.uvAlignedHelpers.values()) {
            helper.visible = false;
          }
          this.landmarkSmoother.reset();
          this.fittingManager.reset();
          resetPlacementStabilityState(this.placementStabilityState);
          resetRigSolverState(this.rigSolverState);
          this.occlusionManager.clear();
        }
        return;
      }

      this.emptyPoseFrames = 0;
      this.hasPose = true;
      this.lastWorldLandmarks = detection.worldLandmarks;
      this.lastPoseTimestampMs = nowMs;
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

    const helper = new THREE.SkeletonHelper(built.skinnedMesh);
    helper.visible = this.showRigSkeleton && templateId === this.activeTemplateId;
    this.overlayScene.add(helper);
    this.rigHelpers.set(templateId, helper);

    this.garmentCache.set(templateId, built);
    if (!this.glbCheckedTemplates.has(templateId)) {
      this.glbCheckedTemplates.add(templateId);
      void this.tryUpgradeTemplateToGlb(templateId);
    }
    return built;
  }

  private async tryUpgradeTemplateToGlb(templateId: GarmentTemplateId): Promise<void> {
    try {
      const glbGarment = await tryLoadGlbGarment(templateId);
      if (!glbGarment || this.disposed) {
        if (glbGarment) {
          disposeGarmentGroup(glbGarment.group);
        }
        return;
      }

      const previous = this.garmentCache.get(templateId);
      if (previous) {
        this.garmentAnchorGroup.remove(previous.group);
        disposeGarmentGroup(previous.group);
      }

      const oldHelper = this.rigHelpers.get(templateId);
      if (oldHelper) {
        this.overlayScene.remove(oldHelper);
        oldHelper.dispose();
      }

      const isActive = this.activeTemplateId === templateId;
      const usingCustomOnGlb = isActive && this.activeCustomTextureUrl !== null;
      glbGarment.group.visible = isActive && !usingCustomOnGlb;
      this.garmentAnchorGroup.add(glbGarment.group);
      setGarmentWireframe(glbGarment.group, this.garmentWireframe);

      const helperTarget = glbGarment.bones.Root.parent
        ? glbGarment.bones.Root
        : glbGarment.skinnedMesh;
      const helper = new THREE.SkeletonHelper(helperTarget);
      helper.visible =
        isActive &&
        !usingCustomOnGlb &&
        this.showRigSkeleton &&
        this.garmentAnchorGroup.visible;
      this.overlayScene.add(helper);
      this.rigHelpers.set(templateId, helper);

      this.garmentCache.set(templateId, glbGarment);
      if (isActive && !usingCustomOnGlb) {
        this.activeGarment = glbGarment;
        if (this.placementScratch.anchored) {
          this.applyGarmentPlacement();
        }
      }
    } catch {
      // Keep procedural SkinnedMesh fallback silently if optional .glb fails to load
    }
  }

  private hideActiveGarmentAndHelpers(): void {
    this.activeGarment.group.visible = false;
    for (const helper of this.rigHelpers.values()) {
      helper.visible = false;
    }
    for (const helper of this.uvAlignedHelpers.values()) {
      helper.visible = false;
    }
  }

  private getOrCreateUvAlignedGarment(templateId: GarmentTemplateId): ProceduralGarmentResult {
    const primary = this.getOrCreateGarment(templateId);
    if (!primary.group.name.startsWith('GlbGarment_')) {
      return primary;
    }

    const existingFallback = this.uvAlignedCache.get(templateId);
    if (existingFallback) {
      return existingFallback;
    }

    const built = buildProceduralGarment(templateId);
    built.group.visible = false;
    this.garmentAnchorGroup.add(built.group);

    const helper = new THREE.SkeletonHelper(built.skinnedMesh);
    helper.visible = false;
    this.overlayScene.add(helper);
    this.uvAlignedHelpers.set(templateId, helper);
    this.uvAlignedCache.set(templateId, built);
    return built;
  }

  private activateResolvedGarment(): void {
    this.activeGarment =
      this.activeCustomTextureUrl !== null
        ? this.getOrCreateUvAlignedGarment(this.activeTemplateId)
        : this.getOrCreateGarment(this.activeTemplateId);

    this.activeGarment.group.visible = true;
    setGarmentWireframe(this.activeGarment.group, this.garmentWireframe);

    const activeHelper = this.getActiveRigHelper();
    if (activeHelper) {
      activeHelper.visible = this.showRigSkeleton && this.garmentAnchorGroup.visible;
    }
  }

  private getActiveRigHelper(): THREE.SkeletonHelper | undefined {
    const primary = this.garmentCache.get(this.activeTemplateId);
    if (this.activeCustomTextureUrl !== null && primary?.group.name.startsWith('GlbGarment_')) {
      return this.uvAlignedHelpers.get(this.activeTemplateId);
    }
    return this.rigHelpers.get(this.activeTemplateId);
  }

  private applyCurrentCustomTexture(): void {
    const url = this.activeCustomTextureUrl;
    if (!url) {
      return;
    }

    const cached = this.customTextureCache.get(url);
    if (cached) {
      // Refresh LRU position on reuse
      this.customTextureCache.delete(url);
      this.customTextureCache.set(url, cached);
      applyGarmentMaterialTexture(this.activeGarment.group, cached, this.activeCustomDominantColor);
      return;
    }

    const targetTemplate = this.activeTemplateId;
    const dominantColor = this.activeCustomDominantColor;
    this.textureLoader.load(
      url,
      (loadedTex) => {
        if (this.disposed) {
          loadedTex.dispose();
          return;
        }
        loadedTex.colorSpace = THREE.SRGBColorSpace;
        loadedTex.wrapS = THREE.RepeatWrapping;
        loadedTex.wrapT = THREE.ClampToEdgeWrapping;
        loadedTex.needsUpdate = true;

        if (this.customTextureCache.size >= MAX_CUSTOM_TEXTURES) {
          for (const [evictKey, evictTex] of this.customTextureCache.entries()) {
            if (evictKey !== this.activeCustomTextureUrl) {
              this.customTextureCache.delete(evictKey);
              evictTex.dispose();
              break;
            }
          }
        }
        this.customTextureCache.set(url, loadedTex);

        if (this.activeCustomTextureUrl === url && this.activeTemplateId === targetTemplate) {
          applyGarmentMaterialTexture(this.activeGarment.group, loadedTex, dominantColor);
        }
      },
      undefined,
      () => {
        // Fallback gracefully to template default texture if backend static asset is unreachable
        if (!this.disposed && this.activeCustomTextureUrl === url) {
          applyGarmentMaterialTexture(this.activeGarment.group, null);
        }
      },
    );
  }

  private applyQualityProfile(profile: QualityProfile): void {
    this.maxDpr = profile.maxDpr;
    const nextDpr = computeClampedDpr(window.devicePixelRatio, this.maxDpr);
    if (nextDpr !== this.dpr) {
      this.dpr = nextDpr;
      this.renderer.setPixelRatio(this.dpr);
      this.foregroundCompositor.resize(
        Math.round(this.width * this.dpr),
        Math.round(this.height * this.dpr),
      );
    }
    if (this.segmenterService) {
      this.segmenterService.setFrameStride(profile.segmenterStride);
      if (profile.segmenterStride === 0) {
        this.currentSegFps = 0;
        this.lastSegInferenceMs = 0;
        this.foregroundCompositor.clearMask();
      }
    }
  }

  private applyGarmentPlacement(): void {
    const fittingResult = this.fittingManager.update(
      this.smoothedLandmarks,
      this.lastWorldLandmarks,
      this.lastDtSec,
    );

    computeGarmentPlacement(
      this.smoothedLandmarks,
      this.activeGarment.spec,
      this.placementScratch,
      this.placementStabilityState,
      {
        mirrored: this.mirrored,
        worldLandmarks: this.lastWorldLandmarks,
        timestampMs: this.lastPoseTimestampMs,
        fitScaleMultiplier: this.fitScaleMultiplier,
        fittingResult,
      },
    );

    if (!this.placementScratch.visible || !this.showGarment) {
      this.garmentAnchorGroup.visible = false;
      this.occlusionManager.clear();
      const helper = this.getActiveRigHelper();
      if (helper) helper.visible = false;
      return;
    }

    this.occlusionManager.update(
      this.smoothedLandmarks,
      this.lastWorldLandmarks,
      this.placementScratch,
      this.activeGarment.spec,
    );

    this.garmentAnchorGroup.visible = true;
    const helper = this.getActiveRigHelper();
    if (helper) {
      helper.visible = this.showRigSkeleton;
    }
    this.garmentAnchorGroup.position.set(
      this.placementScratch.position.x,
      this.placementScratch.position.y,
      this.placementScratch.position.z,
    );
    this.garmentAnchorGroup.rotation.set(
      0,
      this.placementScratch.rotationY,
      this.placementScratch.rotationZ,
    );
    this.garmentAnchorGroup.scale.set(
      this.placementScratch.scale.x,
      this.placementScratch.scale.y,
      this.placementScratch.scale.z,
    );

    updateGarmentRigFromLandmarks(
      this.smoothedLandmarks,
      this.placementScratch,
      this.activeGarment.spec,
      this.activeGarment.bones,
      this.rigSolverState,
      this.lastWorldLandmarks,
      fittingResult.deformation,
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

