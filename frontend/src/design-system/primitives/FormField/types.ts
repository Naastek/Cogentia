import type { ReactElement, ReactNode } from 'react';

export interface FormFieldProps {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  htmlFor?: string;
  required?: boolean;
  /** Stacked labels keep compact toolbars aligned without page-owned label styling. */
  layout?: 'inline' | 'stacked';
  className?: string;
  children: ReactElement;
}
