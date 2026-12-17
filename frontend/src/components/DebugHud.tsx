import { Box, ChevronDown, ChevronUp, Activity } from 'lucide-react';
import { useState } from 'react';
import type { TelemetrySnapshot } from '../rendering/tryOnRenderer';

interface DebugHudProps {
  telemetry: TelemetrySnapshot;
  showLandmarks: boolean;
  showCalibrationCube: boolean;
  onToggleLandmarks: () => void;
  onToggleCalibrationCube: () => void;
}

export function DebugHud({
  telemetry,
  showLandmarks,
  showCalibrationCube,
  onToggleLandmarks,
  onToggleCalibrationCube,
}: DebugHudProps) {
  const [collapsed, setCollapsed] = useState(false);
  const { pose } = telemetry;

  const poseStatusLabel =
    pose.status === 'ready'
      ? `Ready (${pose.delegate ?? 'N/A'})`
      : pose.status === 'initializing'
        ? 'Loading Lite model...'
        : pose.status === 'error'
          ? 'Error'
          : 'Idle';

  return (
    <section className="debug-hud" aria-label="Phase 1 Pose Telemetry HUD">
      <div className="debug-hud-header">
        <div className="debug-hud-title">
          <Activity size={15} color="#38bdf8" aria-hidden="true" />
          <span>Pose Telemetry &amp; Debug</span>
          <span className="hud-chip">
            {poseStatusLabel} · {pose.visibleLandmarksCount}/33 landmarks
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
              Pose Detected: <strong>{pose.hasPose ? 'Yes' : 'No'}</strong>
            </span>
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

