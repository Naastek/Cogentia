import type { ReactNode } from 'react';
import type { LoadingSkeletonProps } from '../LoadingSkeleton/types';

export interface LoadingStateProps {
  /** Always visible so people do not have to infer that the surface is loading. */
  label?: ReactNode;
  description?: ReactNode;
  /** Render a matching skeleton below the status. Defaults to no skeleton. */
  skeleton?: false | LoadingSkeletonProps;
  /** Current progress. Omit for an indeterminate progress bar. */
  progress?: number | null;
  progressMax?: number;
  progressLabel?: ReactNode;
  className?: string;
}
