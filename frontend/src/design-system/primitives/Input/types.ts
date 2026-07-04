import type { InputHTMLAttributes, ReactNode } from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  leadingAdornment?: ReactNode;
  trailingAdornment?: ReactNode;
}
