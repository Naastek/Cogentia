import type { ReactNode } from 'react';
import type { NotificationAction, NotificationTone } from '../../overlays/NotificationStore';

export type FeedbackNoticeProps = {
  tone?: Exclude<NotificationTone, 'loading'> | 'loading';
  title?: ReactNode;
  children: ReactNode;
  action?: NotificationAction;
  progress?: number;
  className?: string;
};
