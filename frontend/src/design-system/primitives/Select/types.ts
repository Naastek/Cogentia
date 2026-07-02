import type { ReactNode, SelectHTMLAttributes } from 'react';

export interface SelectOption {
  label: ReactNode;
  value: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  options?: SelectOption[];
  placeholder?: ReactNode;
  loading?: boolean;
  loadingLabel?: ReactNode;
}
