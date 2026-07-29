import { useCallback, useMemo, useSyncExternalStore, type ReactNode } from 'react';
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

export function NotificationProvider({ children }: { children: ReactNode }) {
  const notifications = useSyncExternalStore(subscribeNotifications, getNotifications, getNotifications);
  const value = useMemo(() => notificationContextValue, []);

  return (
    <NotificationContext.Provider value={value}>
      {children}
      <Portal>
        <div aria-label="通知" className="ds-toast-region">
          {notifications.map((item) => (
            <NotificationItem item={item} key={item.id} />
          ))}
        </div>
      </Portal>
    </NotificationContext.Provider>
  );
}
