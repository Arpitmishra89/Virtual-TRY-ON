import { Activity, Box, ChevronDown, ChevronUp, Grid3X3 } from 'lucide-react';
import { useState } from 'react';
import type { TelemetrySnapshot } from '../rendering/tryOnRenderer';
import type { OneEuroFilterParams, PoseModelVariant, QualityTierMode } from '../types/ar';

interface DebugHudProps {
  telemetry: TelemetrySnapshot;
  poseModelVariant: PoseModelVariant;
  qualityTierMode: QualityTierMode;
  showLandmarks: boolean;
  showCalibrationCube: boolean;
  garmentWireframe: boolean;
  showRigSkeleton: boolean;
  enableOcclusion: boolean;
  visualizeOccluders: boolean;
  enableSegmentation: boolean;
  debugMaskPreview: boolean;
  filterParams: OneEuroFilterParams;
  onTogglePoseModel: () => void;
  onQualityTierModeChange: (mode: QualityTierMode) => void;
  onToggleLandmarks: () => void;
  onToggleCalibrationCube: () => void;
  onToggleGarmentWireframe: () => void;
  onToggleRigSkeleton: () => void;
  onToggleOcclusion: () => void;
  onToggleVisualizeOccluders: () => void;
  onToggleSegmentation: () => void;
  onToggleDebugMaskPreview: () => void;
  onFilterParamsChange: (params: OneEuroFilterParams) => void;
}

export function DebugHud({
  telemetry,
  poseModelVariant,
  qualityTierMode,
  showLandmarks,
  showCalibrationCube,
  garmentWireframe,
  showRigSkeleton,
  enableOcclusion,
  visualizeOccluders,
  enableSegmentation,
  debugMaskPreview,
  filterParams,
  onTogglePoseModel,
  onQualityTierModeChange,
  onToggleLandmarks,
  onToggleCalibrationCube,
  onToggleGarmentWireframe,
  onToggleRigSkeleton,
  onToggleOcclusion,
  onToggleVisualizeOccluders,
  onToggleSegmentation,
  onToggleDebugMaskPreview,
  onFilterParamsChange,
}: DebugHudProps) {
  const [collapsed, setCollapsed] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 640,
  );
  const { pose, garment, occlusion, segmentation, performance } = telemetry;

  const poseStatusLabel =
    pose.status === 'ready'
      ? `Ready (${poseModelVariant.toUpperCase()} · ${pose.delegate ?? 'N/A'})`
      : pose.status === 'initializing'
        ? `Loading ${poseModelVariant.toUpperCase()} model...`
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
          <span className="hud-chip">
            Tier: {performance.tier.toUpperCase()} ({performance.tierMode})
          </span>
        </div>

        <div className="controls-group">
          <label className="tier-select-wrap" title="Adaptive quality tier">
            <span>Tier:</span>
            <select
              aria-label="Quality Tier"
              className="btn btn-sm btn-secondary tier-select"
              value={qualityTierMode}
              onChange={(e) => onQualityTierModeChange(e.target.value as QualityTierMode)}
            >
              <option value="auto">Auto ({performance.tier})</option>
              <option value="high">High</option>
              <option value="balanced">Balanced</option>
              <option value="low">Low</option>
            </select>
          </label>

          <button
            type="button"
            className="btn btn-sm btn-active"
            onClick={onTogglePoseModel}
            title="Switch between MediaPipe PoseLandmarker Full (higher accuracy) and Lite (faster)"
          >
            Pose Model: {poseModelVariant === 'full' ? 'Full' : 'Lite'}
          </button>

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
            className={`btn btn-sm ${showRigSkeleton ? 'btn-active' : 'btn-secondary'}`}
            onClick={onToggleRigSkeleton}
            aria-pressed={showRigSkeleton}
          >
            10-Bone Rig: {showRigSkeleton ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            className={`btn btn-sm ${enableOcclusion ? 'btn-active' : 'btn-secondary'}`}
            onClick={onToggleOcclusion}
            aria-pressed={enableOcclusion}
          >
            Depth Occlusion: {enableOcclusion ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            className={`btn btn-sm ${visualizeOccluders ? 'btn-active' : 'btn-secondary'}`}
            onClick={onToggleVisualizeOccluders}
            aria-pressed={visualizeOccluders}
          >
            Proxy Capsules: {visualizeOccluders ? 'Visible' : 'Hidden'}
          </button>

          <button
            type="button"
            className={`btn btn-sm ${enableSegmentation ? 'btn-active' : 'btn-secondary'}`}
            onClick={onToggleSegmentation}
            aria-pressed={enableSegmentation}
          >
            Skin/Hair Seg: {enableSegmentation ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            className={`btn btn-sm ${debugMaskPreview ? 'btn-active' : 'btn-secondary'}`}
            onClick={onToggleDebugMaskPreview}
            aria-pressed={debugMaskPreview}
          >
            Mask Preview: {debugMaskPreview ? 'On' : 'Off'}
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
              Seg AI:{' '}
              <strong>
                {segmentation.status === 'ready'
                  ? `${segmentation.segFps} FPS (${segmentation.inferenceMs.toFixed(1)} ms · ${segmentation.delegate ?? ''}${segmentation.iosSafeguardActive ? ' iOS CPU' : ''})`
                  : segmentation.status}
              </strong>
            </span>
            <span>
              Inference: <strong>{pose.inferenceMs.toFixed(1)} ms</strong> (avg{' '}
              <strong>{performance.avgPoseInferenceMs.toFixed(1)} ms</strong>)
            </span>
            <span>
              Max DPR: <strong>{performance.maxDprApplied.toFixed(2)}</strong>
            </span>
            <span>
              Cached Textures: <strong>{performance.cachedCustomTextures}</strong>
            </span>
            <span>
              Delegate: <strong>{pose.delegate ?? '—'}</strong>
            </span>
            <span>
              Shoulder Span: <strong>{garment.shoulderWidthScene.toFixed(2)} u</strong>
            </span>
            <span>
              Torso Yaw: <strong>{garment.yawDeg}°</strong>
            </span>
            <span>
              Forearm Occluders:{' '}
              <strong>
                L:{occlusion.leftForearmActive ? 'Active' : 'Off'} · R:
                {occlusion.rightForearmActive ? 'Active' : 'Off'}
              </strong>
            </span>
            <span>
              Template: <strong>{garment.templateId}</strong>
            </span>
            <span>
              Fit Engine: <strong>{garment.fitPreset}</strong> (conf{' '}
              <strong>{Math.round(garment.fittingConfidence * 100)}%</strong>)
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
