import { AlertCircle, CheckCircle2, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Presence } from './Presence';
import { MOTION_PRESETS } from './motion';
import { useReducedMotion } from './useReducedMotion';
import type { NotificationAction, NotificationTone } from './NotificationStore';

type ToastTone = NotificationTone;

export type ToastProps = {
  open: boolean;
  tone?: ToastTone;
  durationMs?: number | null;
  onClose?: () => void;
  onExited?: () => void;
  title?: ReactNode;
  action?: NotificationAction;
  progress?: number;
  resetKey?: number;
  children: ReactNode;
};

function getDefaultDuration(tone: ToastTone) {
  if (tone === 'loading') {
    return null;
  }
  return tone === 'error' ? 6000 : tone === 'success' ? 3000 : 5000;
}

function ToastIcon({ tone }: { tone: ToastTone }) {
  const commonProps = { 'aria-hidden': true, className: 'ds-toast__icon', size: 18 };
  if (tone === 'success') return <CheckCircle2 {...commonProps} />;
  if (tone === 'error') return <AlertCircle {...commonProps} />;
  if (tone === 'warning') return <TriangleAlert {...commonProps} />;
  if (tone === 'loading') return <LoaderCircle {...commonProps} />;
  return <Info {...commonProps} />;
}

export function Toast({ open, tone = 'success', durationMs, onClose, onExited, title, action, progress, resetKey, children }: ToastProps) {
  const [paused, setPaused] = useState(false);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!open || !onClose || paused) {
      return undefined;
    }
    const resolvedDuration = durationMs === undefined ? getDefaultDuration(tone) : durationMs;
    if (resolvedDuration === null || resolvedDuration <= 0) {
      return undefined;
    }
    const timer = window.setTimeout(onClose, resolvedDuration);
    return () => window.clearTimeout(timer);
  }, [durationMs, onClose, open, paused, resetKey, tone]);

  useEffect(() => {
    if (open || !onExited) {
      return undefined;
    }
    const timer = window.setTimeout(onExited, reducedMotion ? 0 : MOTION_PRESETS.feedback.exit);
    return () => window.clearTimeout(timer);
  }, [onExited, open, reducedMotion]);

  return (
    <Presence present={open} preset="feedback">
      {(state) => (
        <div
          aria-live={tone === 'error' ? 'assertive' : 'polite'}
          className={`ds-toast ds-toast--${tone}`}
          data-state={state}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setPaused(false);
            }
          }}
          onFocus={() => setPaused(true)}
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          role={tone === 'error' ? 'alert' : 'status'}
        >
          <ToastIcon tone={tone} />
          <div className="ds-toast__content">
            {title ? <div className="ds-toast__title">{title}</div> : null}
            <div className="ds-toast__message">{children}</div>
            {progress !== undefined ? (
              <div
                aria-label={`进度 ${Math.max(0, Math.min(100, progress))}%`}
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={Math.max(0, Math.min(100, progress))}
                className="ds-toast__progress"
                role="progressbar"
              >
                <span className="ds-feedback-progress__bar" style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
              </div>
            ) : null}
          </div>
          {action ? (
            <button aria-label={action.ariaLabel ?? action.label} className="ds-toast__action" onClick={action.onClick} type="button">
              {action.label}
            </button>
          ) : null}
          {onClose ? (
            <button aria-label="关闭通知" className="ds-toast__close" onClick={onClose} type="button">
              <X aria-hidden size={16} />
            </button>
          ) : null}
        </div>
      )}
    </Presence>
  );
}
