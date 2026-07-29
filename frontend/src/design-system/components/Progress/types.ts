import type { ReactNode } from 'react';

export interface ProgressProps {
  /** A visible label. Use `ariaLabel` when the visible label is not text. */
  label?: ReactNode;
  /** Accessible name for the progress bar. */
  ariaLabel?: string;
  /** Current value. Omit to render an indeterminate progress bar. */
  value?: number | null;
  /** Maximum value for determinate progress. */
  max?: number;
  className?: string;
}
