import { useEffect, useRef, useState } from 'react';
import { Video } from 'lucide-react';
import { TryOnRenderer, type TelemetrySnapshot } from '../rendering/tryOnRenderer';
import type {
  CameraResolution,
  CameraStatus,
  GarmentTemplateId,
  OneEuroFilterParams,
  PoseError,
  PoseStatus,
} from '../types/ar';
import type { PoseService } from '../vision/poseService';

interface TryOnViewportProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  poseService: PoseService | null;
  poseStatus: PoseStatus;
  cameraStatus: CameraStatus;
  mirrored: boolean;
  showLandmarks: boolean;
  showCalibrationCube: boolean;
  templateId: GarmentTemplateId;
  showGarment: boolean;
  garmentWireframe: boolean;
  filterParams: OneEuroFilterParams;
  resolution: CameraResolution | null;
  onTelemetry: (snapshot: TelemetrySnapshot) => void;
  onPoseError: (error: PoseError) => void;
  onContextLostChange: (lost: boolean) => void;
}

/**
 * Synchronizes the webcam <video> element and transparent Three.js <canvas>
 * inside an aspect-locked stage container measured with ResizeObserver.
 */
export function TryOnViewport({
  videoRef,
  poseService,
  poseStatus,
  cameraStatus,
  mirrored,
  showLandmarks,
  showCalibrationCube,
  templateId,
  showGarment,
  garmentWireframe,
  filterParams,
  resolution,
  onTelemetry,
  onPoseError,
  onContextLostChange,
}: TryOnViewportProps) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<TryOnRenderer | null>(null);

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
      filterParams,
      poseService,
      onTelemetry,
      onPoseError,
      onContextLost: () => onContextLostChange(true),
      onContextRestored: () => onContextLostChange(false),
    });

    rendererRef.current = engine;
    engine.start();

    return () => {
      rendererRef.current = null;
      engine.dispose();
    };
  }, [onTelemetry, onPoseError, onContextLostChange]);

  useEffect(() => {
    rendererRef.current?.setPoseService(poseService);
  }, [poseService]);

  useEffect(() => {
    rendererRef.current?.setPoseStatus(poseStatus);
  }, [poseStatus]);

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
    rendererRef.current?.setShowGarment(showGarment);
  }, [showGarment]);

  useEffect(() => {
    rendererRef.current?.setGarmentWireframe(garmentWireframe);
  }, [garmentWireframe]);

  useEffect(() => {
    rendererRef.current?.setFilterParams(filterParams);
  }, [filterParams]);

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
              Phase 2 Garment Overlay: Click <strong>Start Camera</strong> to try on
              procedural T-shirts anchored to your shoulders and torso in real time.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
