import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteMerchantGarment, listMerchantGarments } from './api/merchantClient';
import { CameraControls } from './components/CameraControls';
import { DebugHud } from './components/DebugHud';
import { ErrorBanner } from './components/ErrorBanner';
import { MerchantUploadDrawer } from './components/MerchantUploadDrawer';
import { TemplateSelector } from './components/TemplateSelector';
import { TryOnViewport } from './components/TryOnViewport';
import { WebcamService, classifyCameraError } from './input/webcamService';
import type { TelemetrySnapshot } from './rendering/tryOnRenderer';
import { createTrackedKeypointsBuffer } from './tracking/landmarkMapper';
import { DEFAULT_ONE_EURO_PARAMS } from './tracking/oneEuroFilter';
import type {
  CameraState,
  FitSize,
  GarmentTemplateId,
  MerchantGarment,
  OneEuroFilterParams,
  PoseError,
  PoseModelVariant,
  PoseStatus,
  QualityProfile,
  QualityTierMode,
  SegmenterStatus,
} from './types/ar';
import { PoseService } from './vision/poseService';
import { SegmenterService } from './vision/segmenterService';
import { detectInitialTier, TIER_PROFILES } from './vision/tierManager';

const INITIAL_CAMERA_STATE: CameraState = {
  status: 'idle',
  mirrored: true,
  resolution: null,
  deviceLabel: null,
  error: null,
};

const INITIAL_TELEMETRY: TelemetrySnapshot = {
  renderer: {
    fps: 0,
    width: 0,
    height: 0,
    dpr: 1,
    contextLost: false,
  },
  pose: {
    status: 'idle',
    modelVariant: 'full',
    delegate: null,
    poseFps: 0,
    inferenceMs: 0,
    hasPose: false,
    visibleLandmarksCount: 0,
    trackedKeypoints: createTrackedKeypointsBuffer(),
  },
  garment: {
    templateId: 'crewneck',
    fitPreset: 'regular',
    fittingConfidence: 0,
    visible: false,
    anchored: false,
    hipFallbackActive: false,
    shoulderWidthScene: 0,
    yawDeg: 0,
  },
  occlusion: {
    enabled: true,
    leftForearmActive: false,
    rightForearmActive: false,
    neckActive: false,
    headActive: false,
    calibratedDepthValid: false,
  },
  segmentation: {
    enabled: true,
    status: 'idle',
    delegate: null,
    segFps: 0,
    inferenceMs: 0,
    iosSafeguardActive: false,
  },
  performance: {
    tier: 'high',
    tierMode: 'auto',
    avgPoseInferenceMs: 0,
    maxDprApplied: 1.5,
    cachedCustomTextures: 0,
  },
};

export function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const webcamRef = useRef<WebcamService | null>(null);
  const poseServiceRef = useRef<PoseService | null>(null);
  const segmenterServiceRef = useRef<SegmenterService | null>(null);
  const snapshotCaptureRef = useRef<(() => string | null) | null>(null);

  const [cameraState, setCameraState] = useState<CameraState>(INITIAL_CAMERA_STATE);
  const [poseService, setPoseService] = useState<PoseService | null>(null);
  const [poseModelVariant, setPoseModelVariant] = useState<PoseModelVariant>('full');
  const [poseStatus, setPoseStatus] = useState<PoseStatus>('idle');
  const [segmenterService, setSegmenterService] = useState<SegmenterService | null>(null);
  const [segmenterStatus, setSegmenterStatus] = useState<SegmenterStatus>('idle');
  const [poseError, setPoseError] = useState<PoseError | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY);

  const [templateId, setTemplateId] = useState<GarmentTemplateId>('crewneck');
  const [merchantGarments, setMerchantGarments] = useState<MerchantGarment[]>([]);
  const [selectedMerchantGarment, setSelectedMerchantGarment] = useState<MerchantGarment | null>(
    null,
  );
  const [backendOnline, setBackendOnline] = useState(false);
  const [uploadDrawerOpen, setUploadDrawerOpen] = useState(false);
  const [showGarment, setShowGarment] = useState(true);
  const [fitSize, setFitSize] = useState<FitSize>('regular');
  const [garmentWireframe, setGarmentWireframe] = useState(false);
  const [showRigSkeleton, setShowRigSkeleton] = useState(false);
  const [enableOcclusion, setEnableOcclusion] = useState(true);
  const [visualizeOccluders, setVisualizeOccluders] = useState(false);
  const [enableSegmentation, setEnableSegmentation] = useState(true);
  const [debugMaskPreview, setDebugMaskPreview] = useState(false);
  const [showLandmarks, setShowLandmarks] = useState(false);
  const [showCalibrationCube, setShowCalibrationCube] = useState(false);
  const [qualityTierMode, setQualityTierMode] = useState<QualityTierMode>('auto');
  const [filterParams, setFilterParams] = useState<OneEuroFilterParams>(DEFAULT_ONE_EURO_PARAMS);
  const [contextLost, setContextLost] = useState(false);

  const ensureSegmenterInitialized = useCallback(async () => {
    let activeSeg = segmenterServiceRef.current;
    if (!activeSeg || activeSeg.isDisposed()) {
      activeSeg = new SegmenterService();
      segmenterServiceRef.current = activeSeg;
      setSegmenterService(activeSeg);
    }

    if (activeSeg.isReady()) {
      setSegmenterStatus('ready');
      return;
    }

    setSegmenterStatus('initializing');
    try {
      await activeSeg.init();
      if (!activeSeg.isDisposed()) {
        setSegmenterStatus('ready');
      }
    } catch (err) {
      if (activeSeg.isDisposed()) {
        return;
      }
      setSegmenterStatus('error');
      const segDetails =
        typeof err === 'object' && err !== null && 'details' in err && typeof (err as PoseError).details === 'string'
          ? (err as PoseError).details
          : err instanceof Error
            ? err.message
            : undefined;
      setPoseError({
        code: 'MODEL_LOAD_FAILED',
        message: 'ImageSegmenter could not initialize; depth-proxy occlusion remains active.',
        details: segDetails,
      });
    }
  }, []);

  const ensurePoseInitialized = useCallback(async () => {
    let activePose = poseServiceRef.current;
    if (!activePose || activePose.isDisposed()) {
      activePose = new PoseService({ modelVariant: poseModelVariant });
      poseServiceRef.current = activePose;
      setPoseService(activePose);
    }

    if (activePose.isReady()) {
      setPoseStatus('ready');
      return;
    }

    setPoseStatus('initializing');
    setPoseError(null);
    try {
      await activePose.init();
      if (!activePose.isDisposed()) {
        setPoseStatus('ready');
      }
    } catch (err) {
      if (activePose.isDisposed()) {
        return;
      }
      const structuredError: PoseError =
        typeof err === 'object' && err !== null && 'code' in err && 'message' in err
          ? (err as PoseError)
          : {
              code: 'MODEL_LOAD_FAILED',
              message: 'Failed to initialize MediaPipe PoseLandmarker.',
              details: err instanceof Error ? err.message : String(err),
            };
      setPoseStatus('error');
      setPoseError(structuredError);
    }
  }, [poseModelVariant]);

  const handleTogglePoseModel = useCallback(async () => {
    const nextVariant: PoseModelVariant = poseModelVariant === 'full' ? 'lite' : 'full';
    setPoseModelVariant(nextVariant);

    const activePose = poseServiceRef.current;
    if (!activePose || activePose.isDisposed()) {
      return;
    }

    if (poseStatus === 'idle') {
      void activePose.setModelVariant(nextVariant).catch(() => {});
      return;
    }

    setPoseStatus('initializing');
    setPoseError(null);
    try {
      await activePose.setModelVariant(nextVariant);
      if (!activePose.isDisposed()) {
        setPoseStatus('ready');
      }
    } catch (err) {
      if (activePose.isDisposed()) {
        return;
      }
      setPoseStatus('error');
      const switchDetails =
        typeof err === 'object' && err !== null && 'details' in err && typeof (err as PoseError).details === 'string'
          ? (err as PoseError).details
          : err instanceof Error
            ? err.message
            : undefined;
      setPoseError({
        code: 'MODEL_LOAD_FAILED',
        message: `Failed to switch PoseLandmarker to ${nextVariant.toUpperCase()} model.`,
        details: switchDetails,
      });
    }
  }, [poseModelVariant, poseStatus]);

  const handleStopCamera = useCallback(() => {
    webcamRef.current?.stop();
    setCameraState((prev) => ({
      ...prev,
      status: 'idle',
      resolution: null,
      deviceLabel: null,
    }));
  }, []);

  const handleQualityTierChange = useCallback((profile: QualityProfile) => {
    const activePose = poseServiceRef.current;
    if (
      activePose &&
      !activePose.isDisposed() &&
      profile.recommendedPoseModel !== activePose.getModelVariant()
    ) {
      setPoseModelVariant(profile.recommendedPoseModel);
      setPoseStatus('initializing');
      void activePose
        .setModelVariant(profile.recommendedPoseModel)
        .then(() => {
          if (!activePose.isDisposed()) {
            setPoseStatus('ready');
          }
        })
        .catch(() => {
          // Retain current ready/idle pose status if adaptive switch cannot complete
          if (!activePose.isDisposed() && activePose.isReady()) {
            setPoseStatus('ready');
          }
        });
    }
  }, []);

  const handleStartCamera = useCallback(async () => {
    const videoEl = videoRef.current;
    const webcam = webcamRef.current;
    if (!videoEl || !webcam) {
      return;
    }

    setCameraState((prev) => ({
      ...prev,
      status: 'requesting',
      error: null,
    }));

    void ensurePoseInitialized();

    const effectiveTier = qualityTierMode === 'auto' ? detectInitialTier() : qualityTierMode;
    const targetRes = TIER_PROFILES[effectiveTier];

    try {
      const result = await webcam.start(
        videoEl,
        {
          onMetadataLoaded: (resolution) => {
            setCameraState((prev) => ({ ...prev, resolution }));
          },
          onDisconnected: (disconnectError) => {
            setCameraState((prev) => ({
              ...prev,
              status: 'error',
              resolution: null,
              deviceLabel: null,
              error: disconnectError,
            }));
          },
        },
        {
          idealWidth: targetRes.webcamIdealWidth,
          idealHeight: targetRes.webcamIdealHeight,
        },
      );

      setCameraState((prev) => ({
        ...prev,
        status: 'active',
        resolution: result.resolution,
        deviceLabel: result.deviceLabel,
        error: null,
      }));
    } catch (err) {
      const cameraError =
        typeof err === 'object' && err !== null && 'code' in err && 'message' in err
          ? (err as CameraState['error'])
          : classifyCameraError(err);

      setCameraState((prev) => ({
        ...prev,
        status: 'error',
        resolution: null,
        deviceLabel: null,
        error: cameraError,
      }));
    }
  }, [ensurePoseInitialized, qualityTierMode]);

  const handleToggleMirror = useCallback(() => {
    setCameraState((prev) => ({ ...prev, mirrored: !prev.mirrored }));
  }, []);

  const handleRegisterSnapshotCapture = useCallback((fn: (() => string | null) | null) => {
    snapshotCaptureRef.current = fn;
  }, []);

  const handleCaptureSnapshot = useCallback(() => {
    const dataUrl = snapshotCaptureRef.current?.();
    if (!dataUrl) {
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = dataUrl;
    anchor.download = `tryon-${templateId}-${Date.now()}.png`;
    anchor.click();
  }, [templateId]);

  const handlePoseError = useCallback((err: PoseError) => {
    setPoseStatus('error');
    setPoseError(err);
  }, []);

  const handleSegmenterError = useCallback((err: PoseError) => {
    setSegmenterStatus('error');
    setPoseError(err);
  }, []);

  const handleDismissError = useCallback(() => {
    setCameraState((prev) => ({
      ...prev,
      status: prev.status === 'error' ? 'idle' : prev.status,
      error: null,
    }));
    setPoseError(null);
  }, []);

  // Lazy-load ImageSegmenter only after camera & PoseLandmarker are live
  useEffect(() => {
    if (
      enableSegmentation &&
      cameraState.status === 'active' &&
      poseStatus === 'ready' &&
      segmenterStatus === 'idle'
    ) {
      void ensureSegmenterInitialized();
    }
  }, [
    enableSegmentation,
    cameraState.status,
    poseStatus,
    segmenterStatus,
    ensureSegmenterInitialized,
  ]);

  useEffect(() => {
    let active = true;
    void listMerchantGarments().then(({ online, garments }) => {
      if (!active) {
        return;
      }
      setBackendOnline(online);
      setMerchantGarments(garments);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSelectBuiltInTemplate = useCallback((nextId: GarmentTemplateId) => {
    setSelectedMerchantGarment(null);
    setTemplateId(nextId);
  }, []);

  const handleSelectMerchantGarment = useCallback((garment: MerchantGarment) => {
    setTemplateId(garment.template_id);
    setSelectedMerchantGarment(garment);
    setShowGarment(true);
  }, []);

  const handleMerchantUploaded = useCallback((garment: MerchantGarment) => {
    setBackendOnline(true);
    setMerchantGarments((prev) => [garment, ...prev.filter((item) => item.id !== garment.id)]);
    setTemplateId(garment.template_id);
    setSelectedMerchantGarment(garment);
    setShowGarment(true);
  }, []);

  const handleDeleteMerchantGarment = useCallback(async (garmentId: string) => {
    try {
      await deleteMerchantGarment(garmentId);
      setMerchantGarments((prev) => prev.filter((item) => item.id !== garmentId));
      setSelectedMerchantGarment((prev) => (prev?.id === garmentId ? null : prev));
    } catch {
      // Refresh catalog status silently if delete failed due to server disconnect
      const refreshed = await listMerchantGarments();
      setBackendOnline(refreshed.online);
      setMerchantGarments(refreshed.garments);
    }
  }, []);

  useEffect(() => {
    const webcam = new WebcamService();
    const pose = new PoseService({ modelVariant: 'full' });
    const segmenter = new SegmenterService();
    webcamRef.current = webcam;
    poseServiceRef.current = pose;
    segmenterServiceRef.current = segmenter;
    setPoseService(pose);
    setSegmenterService(segmenter);

    return () => {
      webcam.stop();
      webcamRef.current = null;
      pose.dispose();
      poseServiceRef.current = null;
      setPoseService(null);
      segmenter.dispose();
      segmenterServiceRef.current = null;
      setSegmenterService(null);
    };
  }, []);

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="brand-group">
          <span className="brand-badge">Phase 6 · Optimized Live AR</span>
          <h1 className="app-title">Live AR Virtual Try-On</h1>
        </div>

        <div className="telemetry-strip" aria-label="Renderer telemetry">
          <span className="telemetry-item">
            Render: <strong>{telemetry.renderer.fps} FPS</strong>
          </span>
          <span className="telemetry-item">
            Pose: <strong>{telemetry.pose.poseFps} FPS</strong>
          </span>
          <span className="telemetry-item">
            Seg: <strong>{telemetry.segmentation.segFps} FPS</strong>
          </span>
          <span className="telemetry-item">
            Viewport: <strong>{telemetry.renderer.width}×{telemetry.renderer.height}</strong>
          </span>
          <span className="telemetry-item">
            DPR: <strong>{telemetry.renderer.dpr.toFixed(2)}</strong>
          </span>
        </div>
      </header>

      <ErrorBanner
        cameraError={cameraState.error}
        poseError={poseError}
        contextLost={contextLost}
        onDismiss={handleDismissError}
      />

      <TryOnViewport
        videoRef={videoRef}
        poseService={poseService}
        poseStatus={poseStatus}
        segmenterService={segmenterService}
        segmenterStatus={segmenterStatus}
        cameraStatus={cameraState.status}
        mirrored={cameraState.mirrored}
        showLandmarks={showLandmarks}
        showCalibrationCube={showCalibrationCube}
        templateId={templateId}
        showGarment={showGarment}
        garmentWireframe={garmentWireframe}
        showRigSkeleton={showRigSkeleton}
        enableOcclusion={enableOcclusion}
        visualizeOccluders={visualizeOccluders}
        enableSegmentation={enableSegmentation}
        debugMaskPreview={debugMaskPreview}
        customTextureUrl={selectedMerchantGarment?.texture_url ?? null}
        customDominantColor={selectedMerchantGarment?.dominant_color ?? null}
        poseLocked={telemetry.garment.anchored}
        fitSize={fitSize}
        qualityTierMode={qualityTierMode}
        filterParams={filterParams}
        resolution={cameraState.resolution}
        onTelemetry={setTelemetry}
        onPoseError={handlePoseError}
        onSegmenterError={handleSegmenterError}
        onContextLostChange={setContextLost}
        onQualityTierChange={handleQualityTierChange}
        onRegisterSnapshotCapture={handleRegisterSnapshotCapture}
      />

      <TemplateSelector
        selectedTemplate={templateId}
        selectedMerchantId={selectedMerchantGarment?.id ?? null}
        merchantGarments={merchantGarments}
        backendOnline={backendOnline}
        uploadDrawerOpen={uploadDrawerOpen}
        showGarment={showGarment}
        fitSize={fitSize}
        onSelectTemplate={handleSelectBuiltInTemplate}
        onSelectMerchantGarment={handleSelectMerchantGarment}
        onDeleteMerchantGarment={(id) => void handleDeleteMerchantGarment(id)}
        onToggleUploadDrawer={() => setUploadDrawerOpen((prev) => !prev)}
        onToggleGarment={() => setShowGarment((prev) => !prev)}
        onFitSizeChange={setFitSize}
      />

      <MerchantUploadDrawer
        open={uploadDrawerOpen}
        defaultTemplateId={templateId}
        backendOnline={backendOnline}
        onClose={() => setUploadDrawerOpen(false)}
        onUploaded={handleMerchantUploaded}
      />

      <DebugHud
        telemetry={telemetry}
        poseModelVariant={poseModelVariant}
        qualityTierMode={qualityTierMode}
        showLandmarks={showLandmarks}
        showCalibrationCube={showCalibrationCube}
        garmentWireframe={garmentWireframe}
        showRigSkeleton={showRigSkeleton}
        enableOcclusion={enableOcclusion}
        visualizeOccluders={visualizeOccluders}
        enableSegmentation={enableSegmentation}
        debugMaskPreview={debugMaskPreview}
        filterParams={filterParams}
        onTogglePoseModel={() => void handleTogglePoseModel()}
        onQualityTierModeChange={setQualityTierMode}
        onToggleLandmarks={() => setShowLandmarks((prev) => !prev)}
        onToggleCalibrationCube={() => setShowCalibrationCube((prev) => !prev)}
        onToggleGarmentWireframe={() => setGarmentWireframe((prev) => !prev)}
        onToggleRigSkeleton={() => setShowRigSkeleton((prev) => !prev)}
        onToggleOcclusion={() => setEnableOcclusion((prev) => !prev)}
        onToggleVisualizeOccluders={() => setVisualizeOccluders((prev) => !prev)}
        onToggleSegmentation={() => setEnableSegmentation((prev) => !prev)}
        onToggleDebugMaskPreview={() => setDebugMaskPreview((prev) => !prev)}
        onFilterParamsChange={setFilterParams}
      />

      <CameraControls
        status={cameraState.status}
        mirrored={cameraState.mirrored}
        resolution={cameraState.resolution}
        deviceLabel={cameraState.deviceLabel}
        onStart={handleStartCamera}
        onStop={handleStopCamera}
        onToggleMirror={handleToggleMirror}
        onCaptureSnapshot={handleCaptureSnapshot}
      />
    </main>
  );
}

export default App;
