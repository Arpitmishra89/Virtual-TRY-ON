import { useEffect, useRef, useState } from 'react';
import { Video } from 'lucide-react';
import { TryOnRenderer, type TelemetrySnapshot } from '../rendering/tryOnRenderer';
import type {
  CameraResolution,
  CameraStatus,
  FitSize,
  GarmentTemplateId,
  OneEuroFilterParams,
  PoseError,
  PoseStatus,
  QualityProfile,
  QualityTierMode,
  SegmenterStatus,
} from '../types/ar';
import type { PoseService } from '../vision/poseService';
import type { SegmenterService } from '../vision/segmenterService';

interface TryOnViewportProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  poseService: PoseService | null;
  poseStatus: PoseStatus;
  segmenterService: SegmenterService | null;
  segmenterStatus: SegmenterStatus;
  cameraStatus: CameraStatus;
  mirrored: boolean;
  showLandmarks: boolean;
  showCalibrationCube: boolean;
  templateId: GarmentTemplateId;
  showGarment: boolean;
  garmentWireframe: boolean;
  showRigSkeleton: boolean;
  enableOcclusion: boolean;
  visualizeOccluders: boolean;
  enableSegmentation: boolean;
  debugMaskPreview: boolean;
  customTextureUrl: string | null;
  customDominantColor: string | null;
  poseLocked: boolean;
  fitSize: FitSize;
  qualityTierMode: QualityTierMode;
  filterParams: OneEuroFilterParams;
  resolution: CameraResolution | null;
  onTelemetry: (snapshot: TelemetrySnapshot) => void;
  onPoseError: (error: PoseError) => void;
  onSegmenterError: (error: PoseError) => void;
  onContextLostChange: (lost: boolean) => void;
  onQualityTierChange: (profile: QualityProfile) => void;
  onRegisterSnapshotCapture?: (fn: (() => string | null) | null) => void;
}

/**
 * Synchronizes the webcam <video> element and transparent Three.js <canvas>
 * inside an aspect-locked stage container measured with ResizeObserver.
 */
export function TryOnViewport({
  videoRef,
  poseService,
  poseStatus,
  segmenterService,
  segmenterStatus,
  cameraStatus,
  mirrored,
  showLandmarks,
  showCalibrationCube,
  templateId,
  showGarment,
  garmentWireframe,
  showRigSkeleton,
  enableOcclusion,
  visualizeOccluders,
  enableSegmentation,
  debugMaskPreview,
  customTextureUrl,
  customDominantColor,
  poseLocked,
  fitSize,
  qualityTierMode,
  filterParams,
  resolution,
  onTelemetry,
  onPoseError,
  onSegmenterError,
  onContextLostChange,
  onQualityTierChange,
  onRegisterSnapshotCapture,
}: TryOnViewportProps) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<TryOnRenderer | null>(null);
  const callbacksRef = useRef({
    onTelemetry,
    onPoseError,
    onSegmenterError,
    onContextLostChange,
    onQualityTierChange,
  });
  callbacksRef.current = {
    onTelemetry,
    onPoseError,
    onSegmenterError,
    onContextLostChange,
    onQualityTierChange,
  };

  const aspectRatio =
    resolution && resolution.height > 0 ? resolution.width / resolution.height : 16 / 9;

  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 360,
  });

  useEffect(() => {
    const outer = outerRef.current;
    if (!outer) {
      return;
    }

    const updateStageSize = (): void => {
      const rect = outer.getBoundingClientRect();
      const pad = 24;
      const availW = Math.max(160, rect.width - pad);
      const availH = Math.max(120, rect.height - pad);

      let width = availW;
      let height = width / aspectRatio;
      if (height > availH) {
        height = availH;
        width = height * aspectRatio;
      }

      setStageSize({
        width: Math.floor(width),
        height: Math.floor(height),
      });
    };

    updateStageSize();

    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(updateStageSize);
    observer.observe(outer);
    return () => observer.disconnect();
  }, [aspectRatio]);

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) {
      return;
    }

    const engine = new TryOnRenderer({
      canvas,
      container: stage,
      mirrored,
      showLandmarks,
      showCalibrationCube,
      templateId,
      showGarment,
      garmentWireframe,
      showRigSkeleton,
      enableOcclusion,
      visualizeOccluders,
      enableSegmentation,
      debugMaskPreview,
      filterParams,
      poseService,
      segmenterService,
      onTelemetry: (snapshot) => callbacksRef.current.onTelemetry(snapshot),
      onPoseError: (err) => callbacksRef.current.onPoseError(err),
      onSegmenterError: (err) => callbacksRef.current.onSegmenterError(err),
      onContextLost: () => callbacksRef.current.onContextLostChange(true),
      onContextRestored: () => callbacksRef.current.onContextLostChange(false),
      onQualityTierChange: (profile) => callbacksRef.current.onQualityTierChange(profile),
    });

    rendererRef.current = engine;
    onRegisterSnapshotCapture?.(() => engine.captureSnapshotDataUrl());
    engine.start();

    return () => {
      onRegisterSnapshotCapture?.(null);
      rendererRef.current = null;
      engine.dispose();
    };
    // Instantiate TryOnRenderer once per mount; option updates flow via setter effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    rendererRef.current?.setPoseService(poseService);
  }, [poseService]);

  useEffect(() => {
    rendererRef.current?.setPoseStatus(poseStatus);
  }, [poseStatus]);

  useEffect(() => {
    rendererRef.current?.setSegmenterService(segmenterService);
  }, [segmenterService]);

  useEffect(() => {
    rendererRef.current?.setSegmenterStatus(segmenterStatus);
  }, [segmenterStatus]);

  useEffect(() => {
    rendererRef.current?.setMirrored(mirrored);
  }, [mirrored]);

  useEffect(() => {
    rendererRef.current?.setShowLandmarks(showLandmarks);
  }, [showLandmarks]);

  useEffect(() => {
    rendererRef.current?.setShowCalibrationCube(showCalibrationCube);
  }, [showCalibrationCube]);

  useEffect(() => {
    rendererRef.current?.setTemplate(templateId);
  }, [templateId]);

  useEffect(() => {
    rendererRef.current?.setCustomTexture(customTextureUrl, customDominantColor);
  }, [customTextureUrl, customDominantColor]);

  useEffect(() => {
    rendererRef.current?.setShowGarment(showGarment);
  }, [showGarment]);

  useEffect(() => {
    rendererRef.current?.setGarmentWireframe(garmentWireframe);
  }, [garmentWireframe]);

  useEffect(() => {
    rendererRef.current?.setShowRigSkeleton(showRigSkeleton);
  }, [showRigSkeleton]);

  useEffect(() => {
    rendererRef.current?.setEnableOcclusion(enableOcclusion);
  }, [enableOcclusion]);

  useEffect(() => {
    rendererRef.current?.setVisualizeOccluders(visualizeOccluders);
  }, [visualizeOccluders]);

  useEffect(() => {
    rendererRef.current?.setEnableSegmentation(enableSegmentation);
  }, [enableSegmentation]);

  useEffect(() => {
    rendererRef.current?.setDebugMaskPreview(debugMaskPreview);
  }, [debugMaskPreview]);

  useEffect(() => {
    rendererRef.current?.setFilterParams(filterParams);
  }, [filterParams]);

  useEffect(() => {
    rendererRef.current?.setQualityTierMode(qualityTierMode);
  }, [qualityTierMode]);

  useEffect(() => {
    rendererRef.current?.setFitSize(fitSize);
  }, [fitSize]);

  useEffect(() => {
    rendererRef.current?.setVideoElement(
      cameraStatus === 'active' ? videoRef.current : null,
    );
  }, [cameraStatus, videoRef]);

  useEffect(() => {
    rendererRef.current?.resize(stageSize.width, stageSize.height);
  }, [stageSize.width, stageSize.height]);

  return (
    <div ref={outerRef} className="viewport-container">
      <div
        ref={stageRef}
        className="stage-frame"
        style={{ width: `${stageSize.width}px`, height: `${stageSize.height}px` }}
      >
        <video
          ref={videoRef}
          className={`mirror-video ${mirrored ? 'mirrored' : ''}`}
          playsInline
          muted
          autoPlay
        />
        <canvas ref={canvasRef} className="three-overlay-canvas" />
        {cameraStatus !== 'active' ? (
          <div className="idle-placeholder">
            <Video size={28} color="#38bdf8" aria-hidden="true" />
            <p>
              Click <strong>Start Camera</strong> to preview 3D garments anchored to your upper
              body with real-time pose tracking and foreground occlusion.
            </p>
          </div>
        ) : !poseLocked ? (
          <div className="framing-hint-pill" role="status" aria-live="polite">
            Step back slightly so your head, shoulders, and chest are evenly lit and visible.
          </div>
        ) : null}
      </div>
    </div>
  );
}
