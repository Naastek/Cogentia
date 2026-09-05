import type { ReactNode } from 'react';

export interface FilePickerProps {
  accept?: string;
  className?: string;
  description?: ReactNode;
  disabled?: boolean;
  disabledReason?: string;
  files?: readonly File[];
  id?: string;
  label?: ReactNode;
  multiple?: boolean;
  name?: string;
  onFilesChange?: (files: File[]) => void;
  onReset?: () => void;
  required?: boolean;
  resetLabel?: string;
}
