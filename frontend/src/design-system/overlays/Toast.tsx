import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Portal } from './Portal';
import { Presence } from './Presence';
import { subscribeToast, type ToastInput, type ToastTone } from './ToastStore';

export type ToastProps = {
  open: boolean;
  tone?: ToastTone;
  durationMs?: number;
  onClose?: () => void;
  children: ReactNode;
};

type ToastRecord = ToastInput & {
  id: number;
};

type ToastContextValue = {
  showToast: (toast: ToastInput) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const enqueue = useCallback((toast: ToastInput) => {
    setToasts((current) => [...current, { ...toast, id: Date.now() + Math.random() }].slice(-4));
  }, []);
  const value = useMemo(() => ({ showToast: enqueue }), [enqueue]);

  useEffect(() => {
    return subscribeToast(enqueue);
  }, [enqueue]);

  function closeToast(id: number) {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }

  return (
    <ToastContext.Provider value={value}>
      {children}
      <Portal>
        <div className="ds-toast-region" aria-label="通知">
          {toasts.map((toast) => (
            <Toast key={toast.id} open tone={toast.tone} durationMs={toast.durationMs} onClose={() => closeToast(toast.id)}>
              {toast.message}
            </Toast>
          ))}
        </div>
      </Portal>
    </ToastContext.Provider>
  );
}

export function Toast({ open, tone = 'success', durationMs, onClose, children }: ToastProps) {
  useEffect(() => {
    if (!open || !onClose) {
      return undefined;
    }
    const timer = window.setTimeout(onClose, durationMs ?? (tone === 'success' ? 3000 : 6000));
    return () => window.clearTimeout(timer);
  }, [durationMs, onClose, open, tone]);

  return (
    <Presence present={open}>
      {(state) => (
        <div className={`ds-toast ds-toast--${tone}`} aria-live={tone === 'error' ? 'assertive' : 'polite'} data-state={state} role="status">
          <span>{children}</span>
          {onClose ? (
            <button aria-label="关闭通知" className="ds-toast__close" onClick={onClose} type="button">
              ×
            </button>
          ) : null}
        </div>
      )}
    </Presence>
  );
}

export type { ToastInput, ToastTone };
