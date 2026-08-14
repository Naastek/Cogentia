import { useEffect, useId, useRef } from 'react';
import { notify, type NotificationHandle, type NotificationTone } from './NotificationStore';

export type OperationNotificationProps = {
  /** A stable business key is preferred when the same workflow can rerender or remount. */
  dedupeKey?: string;
  durationMs?: number | null;
  message?: string | null;
  progress?: number;
  title?: string;
  tone?: NotificationTone;
};

/**
 * Declarative adapter for legacy state-driven operation feedback.
 * New event handlers should call `notification` or `beginAppOperation` directly.
 */
export function OperationNotification({
  dedupeKey,
  durationMs,
  message,
  progress,
  title,
  tone = 'info'
}: OperationNotificationProps) {
  const generatedId = useId();
  const handleRef = useRef<NotificationHandle | null>(null);
  const toneRef = useRef<NotificationTone>(tone);

  useEffect(() => {
    if (!message) {
      if (toneRef.current === 'loading') handleRef.current?.dismiss();
      handleRef.current = null;
      return;
    }

    handleRef.current = notify({
      dedupeKey: dedupeKey ?? `operation-feedback:${generatedId}`,
      durationMs,
      message,
      progress,
      title,
      tone
    });
    toneRef.current = tone;
  }, [dedupeKey, durationMs, generatedId, message, progress, title, tone]);

  useEffect(() => () => {
    if (toneRef.current === 'loading') handleRef.current?.dismiss();
  }, []);

  return null;
}
