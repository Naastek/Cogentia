import type { CSSProperties, ReactNode } from 'react';

export interface SelectOption {
  label: ReactNode;
  value: string;
  disabled?: boolean;
}

export interface SelectProps {
  ariaLabel?: string;
  className?: string;
  defaultValue?: string;
  defaultOpen?: boolean;
  disabled?: boolean;
  id?: string;
  loading?: boolean;
  loadingLabel?: ReactNode;
  menuClassName?: string;
  menuFooter?: ReactNode;
  menuMinWidth?: number;
  name?: string;
  onBlur?: () => void;
  onValueChange?: (value: string) => void;
  options?: SelectOption[];
  placeholder?: ReactNode;
  style?: CSSProperties;
  value?: string;
}

export interface MultiSelectProps {
  ariaLabel?: string;
  className?: string;
  defaultOpen?: boolean;
  disabled?: boolean;
  id?: string;
  name?: string;
  onValueChange: (value: string[]) => void;
  options?: SelectOption[];
  placeholder?: ReactNode;
  style?: CSSProperties;
  value: string[];
}
