import type { ReactNode } from 'react';
import type { NotificationAction } from '../../overlays/NotificationStore';

export type FeedbackNoticeProps = {
  /** A current condition or recovery path. Operation results use notifications; progress uses LoadingState. */
  tone?: 'info' | 'warning' | 'error';
  title?: ReactNode;
  children: ReactNode;
  action?: NotificationAction;
  className?: string;
};
