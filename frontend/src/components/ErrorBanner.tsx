import { AlertTriangle } from 'lucide-react';
import type { CameraError, PoseError } from '../types/ar';

interface ErrorBannerProps {
  cameraError: CameraError | null;
  poseError: PoseError | null;
  contextLost: boolean;
  onDismiss: () => void;
}

export function ErrorBanner({
  cameraError,
  poseError,
  contextLost,
  onDismiss,
}: ErrorBannerProps) {
  if (!cameraError && !poseError && !contextLost) {
    return null;
  }

  let title = 'Error';
  let message = '';
  let details: string | undefined;

  if (contextLost) {
    title = 'WebGL Context Lost';
    message =
      'Graphics context was interrupted by the browser. Waiting for automatic recovery or reload the page.';
  } else if (cameraError) {
    title = `Camera Error (${cameraError.code})`;
    message = cameraError.message;
    details = cameraError.details;
  } else if (poseError) {
    title = `Pose Detection Error (${poseError.code})`;
    message = poseError.message;
    details = poseError.details;
  }

  return (
    <div className="error-banner" role="alert">
      <div className="error-banner-body">
        <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
        <div>
          <div className="error-banner-title">{title}</div>
          <div>{message}</div>
          {details ? (
            <div style={{ marginTop: 4, opacity: 0.8, fontSize: 12 }}>{details}</div>
          ) : null}
        </div>
      </div>
      {!contextLost ? (
        <button type="button" className="error-dismiss-btn" onClick={onDismiss}>
          Dismiss
        </button>
      ) : null}
    </div>
  );
}
