import { useCallback, useEffect, useRef, useState } from 'react';
import { CameraControls } from './components/CameraControls';
import { DebugHud } from './components/DebugHud';
import { ErrorBanner } from './components/ErrorBanner';
import { TemplateSelector } from './components/TemplateSelector';
import { TryOnViewport } from './components/TryOnViewport';
import { WebcamService, classifyCameraError } from './input/webcamService';
import type { TelemetrySnapshot } from './rendering/tryOnRenderer';
import { createTrackedKeypointsBuffer } from './tracking/landmarkMapper';
import { DEFAULT_ONE_EURO_PARAMS } from './tracking/oneEuroFilter';
import type {
  CameraState,
  GarmentTemplateId,
  OneEuroFilterParams,
  PoseError,
  PoseStatus,
} from './types/ar';
import { PoseService } from './vision/poseService';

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
    delegate: null,
    poseFps: 0,
    inferenceMs: 0,
    hasPose: false,
    visibleLandmarksCount: 0,
    trackedKeypoints: createTrackedKeypointsBuffer(),
  },
  garment: {
    templateId: 'crewneck',
    visible: false,
    anchored: false,
    hipFallbackActive: false,
    shoulderWidthScene: 0,
  },
};

export function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const webcamRef = useRef<WebcamService | null>(null);
  const poseServiceRef = useRef<PoseService | null>(null);

  const [cameraState, setCameraState] = useState<CameraState>(INITIAL_CAMERA_STATE);
  const [poseService, setPoseService] = useState<PoseService | null>(null);
  const [poseStatus, setPoseStatus] = useState<PoseStatus>('idle');
  const [poseError, setPoseError] = useState<PoseError | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY);

  const [templateId, setTemplateId] = useState<GarmentTemplateId>('crewneck');
  const [showGarment, setShowGarment] = useState(true);
  const [garmentWireframe, setGarmentWireframe] = useState(false);
  const [showLandmarks, setShowLandmarks] = useState(false);
  const [showCalibrationCube, setShowCalibrationCube] = useState(false);
  const [filterParams, setFilterParams] = useState<OneEuroFilterParams>(DEFAULT_ONE_EURO_PARAMS);
  const [contextLost, setContextLost] = useState(false);

  const ensurePoseInitialized = useCallback(async () => {
    let activePose = poseServiceRef.current;
    if (!activePose || activePose.isDisposed()) {
      activePose = new PoseService();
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
  }, []);

  const handleStopCamera = useCallback(() => {
    webcamRef.current?.stop();
    setCameraState((prev) => ({
      ...prev,
      status: 'idle',
      resolution: null,
      deviceLabel: null,
    }));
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

    try {
      const result = await webcam.start(videoEl, {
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
      });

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
  }, [ensurePoseInitialized]);

  const handleToggleMirror = useCallback(() => {
    setCameraState((prev) => ({ ...prev, mirrored: !prev.mirrored }));
  }, []);

  const handlePoseError = useCallback((err: PoseError) => {
    setPoseStatus('error');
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

  useEffect(() => {
    const webcam = new WebcamService();
    const pose = new PoseService();
    webcamRef.current = webcam;
    poseServiceRef.current = pose;
    setPoseService(pose);

    return () => {
      webcam.stop();
      webcamRef.current = null;
      pose.dispose();
      poseServiceRef.current = null;
      setPoseService(null);
    };
  }, []);

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="brand-group">
          <span className="brand-badge">Phase 2 · Garment Overlay</span>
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
        cameraStatus={cameraState.status}
        mirrored={cameraState.mirrored}
        showLandmarks={showLandmarks}
        showCalibrationCube={showCalibrationCube}
        templateId={templateId}
        showGarment={showGarment}
        garmentWireframe={garmentWireframe}
        filterParams={filterParams}
        resolution={cameraState.resolution}
        onTelemetry={setTelemetry}
        onPoseError={handlePoseError}
        onContextLostChange={setContextLost}
      />

      <TemplateSelector
        selectedTemplate={templateId}
        showGarment={showGarment}
        onSelectTemplate={setTemplateId}
        onToggleGarment={() => setShowGarment((prev) => !prev)}
      />

      <DebugHud
        telemetry={telemetry}
        showLandmarks={showLandmarks}
        showCalibrationCube={showCalibrationCube}
        garmentWireframe={garmentWireframe}
        filterParams={filterParams}
        onToggleLandmarks={() => setShowLandmarks((prev) => !prev)}
        onToggleCalibrationCube={() => setShowCalibrationCube((prev) => !prev)}
        onToggleGarmentWireframe={() => setGarmentWireframe((prev) => !prev)}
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
      />
    </main>
  );
}

export default App;
