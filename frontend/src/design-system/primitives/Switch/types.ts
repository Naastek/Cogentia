import type { ReactNode } from 'react';

export interface SwitchProps {
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
  id?: string;
}
