import { getApiErrorMessage } from '../api/errorGuidance';
import {
  notification,
  type NotificationAction,
  type NotificationHandle
} from '../design-system';

export type AppFeedbackOptions = {
  action?: NotificationAction;
  dedupeKey?: string;
  durationMs?: number | null;
  title?: string;
};

export function appApiErrorMessage(error: unknown, fallback = '操作失败，请稍后重试。') {
  return getApiErrorMessage(error, fallback);
}

/**
 * Application seam between API error semantics and the presentation-only
 * Design System feedback controller.
 */
export function notifyApiError(
  error: unknown,
  fallback = '操作失败，请稍后重试。',
  options: AppFeedbackOptions = {}
): NotificationHandle {
  return notification.error(appApiErrorMessage(error, fallback), options);
}

export function beginAppOperation(
  message: string,
  options: Omit<AppFeedbackOptions, 'durationMs'> & { progress?: number } = {}
): NotificationHandle {
  return notification.loading(message, options);
}
