import type { ReactNode } from 'react';

export type ContextNoteProps = {
  title?: string;
  children: ReactNode;
  /** Static interpretation boundary, not an operation failure or a request to act. */
  tone?: 'neutral' | 'caution';
  className?: string;
};
