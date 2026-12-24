import { useSyncExternalStore } from 'react';
import { keepFocus } from './focus';
import { CloseIcon, ErrorIcon, InfoIcon } from './icons';
import type { ToastStore } from './toast-store';

export function Toasts({ store }: { store: ToastStore }) {
  const toast = useSyncExternalStore(store.subscribe, store.current);
  return (
    <div className="toasts" aria-live="polite" onMouseDown={keepFocus}>
      {toast && (
        <div className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
          {toast.kind === 'error' ? <ErrorIcon /> : <InfoIcon />}
          <div>
            <strong>{toast.kind === 'error' ? 'Error' : 'Info'}</strong>
            {toast.text}
            {toast.action && (
              <button type="button" className="action" onClick={toast.action.run}>
                {toast.action.label}
              </button>
            )}
          </div>
          <button type="button" className="close" aria-label="Close message" onClick={store.clear}>
            <CloseIcon />
          </button>
        </div>
      )}
    </div>
  );
}
