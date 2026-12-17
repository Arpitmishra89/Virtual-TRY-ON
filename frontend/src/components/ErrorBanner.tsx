import { AlertTriangle } from 'lucide-react';
import type { CameraError } from '../types/ar';

interface ErrorBannerProps {
  error: CameraError | null;
  contextLost: boolean;
  onDismiss: () => void;
}

export function ErrorBanner({ error, contextLost, onDismiss }: ErrorBannerProps) {
  if (!error && !contextLost) {
    return null;
  }

  const title = contextLost ? 'WebGL Context Lost' : `Camera Error (${error?.code})`;
  const message = contextLost
    ? 'Graphics context was interrupted by the browser. Waiting for automatic recovery or reload the page.'
    : error?.message ?? 'An unknown camera error occurred.';

  return (
    <div className="error-banner" role="alert">
      <div className="error-banner-body">
        <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
        <div>
          <div className="error-banner-title">{title}</div>
          <div>{message}</div>
          {!contextLost && error?.details ? (
            <div style={{ marginTop: 4, opacity: 0.8, fontSize: 12 }}>{error.details}</div>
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

