import { Activity, Box, ChevronDown, ChevronUp, Grid3X3 } from 'lucide-react';
import { useState } from 'react';
import type { TelemetrySnapshot } from '../rendering/tryOnRenderer';
import type { OneEuroFilterParams } from '../types/ar';

interface DebugHudProps {
  telemetry: TelemetrySnapshot;
  showLandmarks: boolean;
  showCalibrationCube: boolean;
  garmentWireframe: boolean;
  filterParams: OneEuroFilterParams;
  onToggleLandmarks: () => void;
  onToggleCalibrationCube: () => void;
  onToggleGarmentWireframe: () => void;
  onFilterParamsChange: (params: OneEuroFilterParams) => void;
}

export function DebugHud({
  telemetry,
  showLandmarks,
  showCalibrationCube,
  garmentWireframe,
  filterParams,
  onToggleLandmarks,
  onToggleCalibrationCube,
  onToggleGarmentWireframe,
  onFilterParamsChange,
}: DebugHudProps) {
  const [collapsed, setCollapsed] = useState(false);
  const { pose, garment } = telemetry;

  const poseStatusLabel =
    pose.status === 'ready'
      ? `Ready (${pose.delegate ?? 'N/A'})`
      : pose.status === 'initializing'
        ? 'Loading Lite model...'
        : pose.status === 'error'
          ? 'Error'
          : 'Idle';

  return (
    <section className="debug-hud" aria-label="Phase 2 Pose & Garment Telemetry HUD">
      <div className="debug-hud-header">
        <div className="debug-hud-title">
          <Activity size={15} color="#38bdf8" aria-hidden="true" />
          <span>Pose &amp; Garment Telemetry</span>
          <span className="hud-chip">
            {poseStatusLabel} · {pose.visibleLandmarksCount}/33 landmarks
          </span>
          <span className="hud-chip">
            Shirt: {garment.anchored ? 'Anchored' : 'Waiting for shoulders'}
            {garment.hipFallbackActive ? ' (Hip Ratio Fallback)' : ''}
          </span>
        </div>

        <div className="controls-group">
          <button
            type="button"
            className={`btn btn-sm ${showLandmarks ? 'btn-active' : 'btn-secondary'}`}
            onClick={onToggleLandmarks}
            aria-pressed={showLandmarks}
          >
            33-Point Skeleton: {showLandmarks ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            className={`btn btn-sm ${garmentWireframe ? 'btn-active' : 'btn-secondary'}`}
            onClick={onToggleGarmentWireframe}
            aria-pressed={garmentWireframe}
          >
            <Grid3X3 size={14} aria-hidden="true" />
            Mesh Wireframe: {garmentWireframe ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            className={`btn btn-sm ${showCalibrationCube ? 'btn-active' : 'btn-secondary'}`}
            onClick={onToggleCalibrationCube}
            aria-pressed={showCalibrationCube}
          >
            <Box size={14} aria-hidden="true" />
            Cube: {showCalibrationCube ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-expanded={!collapsed}
          >
            {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            {collapsed ? 'Expand' : 'Collapse'}
          </button>
        </div>
      </div>

      {!collapsed ? (
        <div className="debug-hud-body">
          <div className="hud-metrics-row">
            <span>
              Pose AI: <strong>{pose.poseFps} FPS</strong>
            </span>
            <span>
              Inference: <strong>{pose.inferenceMs.toFixed(1)} ms</strong>
            </span>
            <span>
              Delegate: <strong>{pose.delegate ?? '—'}</strong>
            </span>
            <span>
              Shoulder Span: <strong>{garment.shoulderWidthScene.toFixed(2)} u</strong>
            </span>
            <span>
              Template: <strong>{garment.templateId}</strong>
            </span>
          </div>

          <div className="filter-sliders">
            <label className="slider-control">
              <span>
                One Euro minCutoff: <strong>{filterParams.minCutoff.toFixed(2)} Hz</strong>
              </span>
              <input
                type="range"
                min={0.2}
                max={4.0}
                step={0.1}
                value={filterParams.minCutoff}
                onChange={(e) =>
                  onFilterParamsChange({
                    ...filterParams,
                    minCutoff: Number(e.target.value),
                  })
                }
              />
            </label>

            <label className="slider-control">
              <span>
                One Euro beta: <strong>{filterParams.beta.toFixed(2)}</strong>
              </span>
              <input
                type="range"
                min={0}
                max={0.5}
                step={0.01}
                value={filterParams.beta}
                onChange={(e) =>
                  onFilterParamsChange({
                    ...filterParams,
                    beta: Number(e.target.value),
                  })
                }
              />
            </label>
          </div>

          <div className="keypoints-grid" aria-label="Tracked upper-body keypoints">
            {pose.trackedKeypoints.map((kp) => (
              <div
                key={kp.index}
                className={`keypoint-chip ${kp.visible ? 'visible' : 'missing'}`}
                title={`Visibility: ${kp.visibility.toFixed(2)}`}
              >
                <span className="keypoint-dot" />
                <span>{kp.label}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
