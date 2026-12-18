import { Camera, CameraOff, Download, FlipHorizontal2 } from 'lucide-react';
import type { CameraResolution, CameraStatus } from '../types/ar';

interface CameraControlsProps {
  status: CameraStatus;
  mirrored: boolean;
  resolution: CameraResolution | null;
  deviceLabel: string | null;
  onStart: () => void;
  onStop: () => void;
  onToggleMirror: () => void;
  onCaptureSnapshot: () => void;
}

export function CameraControls({
  status,
  mirrored,
  resolution,
  deviceLabel,
  onStart,
  onStop,
  onToggleMirror,
  onCaptureSnapshot,
}: CameraControlsProps) {
  const isActive = status === 'active';
  const isRequesting = status === 'requesting';

  const statusText =
    status === 'active'
      ? `Live${resolution ? ` · ${resolution.width}×${resolution.height}` : ''}${deviceLabel ? ` (${deviceLabel})` : ''}`
      : status === 'requesting'
        ? 'Requesting camera permission...'
        : status === 'error'
          ? 'Camera unavailable'
          : 'Camera stopped';

  return (
    <div className="controls-bar">
      <div className="controls-group">
        {!isActive ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={onStart}
            disabled={isRequesting}
          >
            <Camera size={16} aria-hidden="true" />
            {isRequesting ? 'Starting Camera...' : 'Start Camera'}
          </button>
        ) : (
          <button type="button" className="btn btn-danger" onClick={onStop}>
            <CameraOff size={16} aria-hidden="true" />
            Stop Camera
          </button>
        )}

        <button
          type="button"
          className="btn btn-secondary"
          onClick={onToggleMirror}
          aria-pressed={mirrored}
        >
          <FlipHorizontal2 size={16} aria-hidden="true" />
          Mirror: {mirrored ? 'On' : 'Off'}
        </button>

        <button
          type="button"
          className="btn btn-secondary"
          onClick={onCaptureSnapshot}
          disabled={!isActive}
          title="Save a local PNG snapshot from your browser (nothing is uploaded)"
        >
          <Download size={16} aria-hidden="true" />
          Snap Look
        </button>
      </div>

      <div className="status-pill" aria-live="polite">
        <span
          className={`status-dot ${isActive ? 'active' : status === 'error' ? 'error' : ''}`}
        />
        <span>{statusText}</span>
      </div>
    </div>
  );
}

