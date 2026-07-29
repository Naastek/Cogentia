import { createContext } from 'react';
import type { NotificationHandle, NotificationInput, NotificationUpdate } from './NotificationStore';

export type NotificationContextValue = {
  notify: (input: NotificationInput) => NotificationHandle;
  dismiss: (id: string) => void;
  dismissAll: () => void;
  update: (id: string, input: NotificationUpdate) => void;
};

export const NotificationContext = createContext<NotificationContextValue | null>(null);
