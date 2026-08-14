import { useCallback, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { AcknowledgementDialog } from './AcknowledgementDialog';
import {
  dismissAcknowledgement,
  getAcknowledgements,
  removeAcknowledgement,
  subscribeAcknowledgements,
  type AcknowledgementRecord
} from './AcknowledgementStore';
import {
  dismissAllNotifications,
  dismissNotification,
  getNotifications,
  notify,
  removeNotification,
  subscribeNotifications,
  updateNotification,
  type NotificationRecord
} from './NotificationStore';
import { NotificationContext, type NotificationContextValue } from './NotificationContext';
import { Portal } from './Portal';
import { Toast } from './Toast';
import { MOTION_PRESETS } from './motion';
import { useReducedMotion } from './useReducedMotion';

const notificationContextValue: NotificationContextValue = {
  notify,
  dismiss: dismissNotification,
  dismissAll: dismissAllNotifications,
  update: updateNotification
};

function NotificationItem({ item }: { item: NotificationRecord }) {
  const close = useCallback(() => dismissNotification(item.id), [item.id]);
  const remove = useCallback(() => removeNotification(item.id), [item.id]);

  return (
    <Toast
      action={item.action}
      durationMs={item.durationMs}
      onClose={close}
      onExited={remove}
      open={item.open}
      progress={item.progress}
      resetKey={item.updatedAt}
      title={item.title}
      tone={item.tone}
    >
      {item.message}
    </Toast>
  );
}

function AcknowledgementItem({ item }: { item: AcknowledgementRecord }) {
  const reducedMotion = useReducedMotion();
  useEffect(() => {
    if (item.open) return undefined;
    const timer = window.setTimeout(
      () => removeAcknowledgement(item.id),
      reducedMotion ? 0 : MOTION_PRESETS.overlay.exit
    );
    return () => window.clearTimeout(timer);
  }, [item.id, item.open, reducedMotion]);

  return (
    <AcknowledgementDialog
      confirmLabel={item.confirmLabel}
      message={item.message}
      onClose={() => dismissAcknowledgement(item.id, 'close')}
      onConfirm={() => dismissAcknowledgement(item.id, 'confirm')}
      open={item.open}
      title={item.title ?? '请知悉'}
      tone={item.tone}
    />
  );
}

export function NotificationProvider({ children }: { children: ReactNode }) {
  const notifications = useSyncExternalStore(subscribeNotifications, getNotifications, getNotifications);
  const acknowledgements = useSyncExternalStore(subscribeAcknowledgements, getAcknowledgements, getAcknowledgements);
  const value = useMemo(() => notificationContextValue, []);

  return (
    <NotificationContext.Provider value={value}>
      {children}
      <Portal>
        <div aria-label="通知" className="ds-toast-region">
          {[...notifications].reverse().map((item) => (
            <NotificationItem item={item} key={item.id} />
          ))}
        </div>
      </Portal>
      {acknowledgements[0] ? <AcknowledgementItem item={acknowledgements[0]} /> : null}
    </NotificationContext.Provider>
  );
}
