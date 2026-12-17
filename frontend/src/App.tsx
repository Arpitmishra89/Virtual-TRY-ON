import { useCallback, useEffect, useRef, useState } from 'react';
import { CameraControls } from './components/CameraControls';
import { ErrorBanner } from './components/ErrorBanner';
import { TryOnViewport } from './components/TryOnViewport';
import { WebcamService, classifyCameraError } from './input/webcamService';
import type { CameraState, RendererMetrics } from './types/ar';

const INITIAL_CAMERA_STATE: CameraState = {
  status: 'idle',
  mirrored: true,
  resolution: null,
  deviceLabel: null,
  error: null,
};

const INITIAL_METRICS: RendererMetrics = {
  fps: 0,
  width: 0,
  height: 0,
  dpr: 1,
  contextLost: false,
};

export function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const webcamRef = useRef<WebcamService | null>(null);

  const [cameraState, setCameraState] = useState<CameraState>(INITIAL_CAMERA_STATE);
  const [metrics, setMetrics] = useState<RendererMetrics>(INITIAL_METRICS);
  const [contextLost, setContextLost] = useState(false);

  if (!webcamRef.current) {
    webcamRef.current = new WebcamService();
  }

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
  }, []);

  const handleToggleMirror = useCallback(() => {
    setCameraState((prev) => ({ ...prev, mirrored: !prev.mirrored }));
  }, []);

  const handleDismissError = useCallback(() => {
    setCameraState((prev) => ({
      ...prev,
      status: prev.status === 'error' ? 'idle' : prev.status,
      error: null,
    }));
  }, []);

  useEffect(() => {
    return () => {
      webcamRef.current?.stop();
    };
  }, []);

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="brand-group">
          <span className="brand-badge">Phase 0</span>
          <h1 className="app-title">Live AR Virtual Try-On</h1>
        </div>

        <div className="telemetry-strip" aria-label="Renderer telemetry">
          <span className="telemetry-item">
            Render: <strong>{metrics.fps} FPS</strong>
          </span>
          <span className="telemetry-item">
            Viewport: <strong>{metrics.width}×{metrics.height}</strong>
          </span>
          <span className="telemetry-item">
            DPR: <strong>{metrics.dpr.toFixed(2)}</strong>
          </span>
        </div>
      </header>

      <ErrorBanner
        error={cameraState.error}
        contextLost={contextLost}
        onDismiss={handleDismissError}
      />

      <TryOnViewport
        videoRef={videoRef}
        status={cameraState.status}
        mirrored={cameraState.mirrored}
        resolution={cameraState.resolution}
        onMetrics={setMetrics}
        onContextLostChange={setContextLost}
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

