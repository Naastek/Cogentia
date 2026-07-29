import type { ReactNode } from 'react';
import { notify, type NotificationAction, type NotificationHandle, type NotificationInput, type NotificationTone } from './NotificationStore';

/** Backward-compatible aliases for existing `showToast` callers. */
export type ToastTone = NotificationTone;
export type ToastInput = NotificationInput;
export type ToastOptions = {
  durationMs?: number | null;
  id?: string;
  dedupeKey?: string;
  title?: ReactNode;
  action?: NotificationAction;
  progress?: number;
};

const toastSubscribers = new Set<(toast: ToastInput) => void>();

export function showToast(tone: ToastTone, message: ReactNode, options: ToastOptions = {}): NotificationHandle {
  const input: ToastInput = { tone, message, ...options };
  for (const subscriber of toastSubscribers) {
    subscriber(input);
  }
  return notify(input);
}

export function subscribeToast(subscriber: (toast: ToastInput) => void) {
  toastSubscribers.add(subscriber);
  return () => toastSubscribers.delete(subscriber);
}
