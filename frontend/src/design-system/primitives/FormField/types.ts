import type { ReactElement, ReactNode } from 'react';

export interface FormFieldProps {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  htmlFor?: string;
  required?: boolean;
  /** Labels sit above controls by default. Use inline only for a deliberate compact single-row field; shared styles own both layouts. */
  layout?: 'inline' | 'stacked';
  className?: string;
  children: ReactElement;
}
