import { useEffect, useRef, useState } from 'react';
import { Video } from 'lucide-react';
import { Phase0Renderer } from '../rendering/phase0Renderer';
import type { CameraResolution, CameraStatus, RendererMetrics } from '../types/ar';

interface TryOnViewportProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  status: CameraStatus;
  mirrored: boolean;
  resolution: CameraResolution | null;
  onMetrics: (metrics: RendererMetrics) => void;
  onContextLostChange: (lost: boolean) => void;
}

/**
 * Synchronizes the webcam <video> element and transparent Three.js <canvas>
 * inside an aspect-locked stage container measured with ResizeObserver.
 */
export function TryOnViewport({
  videoRef,
  status,
  mirrored,
  resolution,
  onMetrics,
  onContextLostChange,
}: TryOnViewportProps) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<Phase0Renderer | null>(null);

  const aspectRatio = resolution && resolution.height > 0
    ? resolution.width / resolution.height
    : 16 / 9;

  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 360,
  });

  // Fit the stage frame inside the available viewport while preserving exact video aspect ratio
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

  // Initialize and clean up the Three.js Phase0Renderer independently of React frame updates
  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) {
      return;
    }

    const engine = new Phase0Renderer({
      canvas,
      container: stage,
      mirrored,
      onMetrics,
      onContextLost: () => onContextLostChange(true),
      onContextRestored: () => onContextLostChange(false),
    });

    rendererRef.current = engine;
    engine.start();

    return () => {
      rendererRef.current = null;
      engine.dispose();
    };
  }, [onMetrics, onContextLostChange]);

  useEffect(() => {
    rendererRef.current?.setMirrored(mirrored);
  }, [mirrored]);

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
        {status !== 'active' ? (
          <div className="idle-placeholder">
            <Video size={28} color="#38bdf8" aria-hidden="true" />
            <p>
              Phase 0 Foundation: Click <strong>Start Camera</strong> to display the webcam feed
              underneath the transparent Three.js WebGL overlay.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

