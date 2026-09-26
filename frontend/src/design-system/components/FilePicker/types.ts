import type { AriaAttributes, ReactNode } from 'react';
import type { ButtonVariant } from '../../primitives/Button/types';

export interface FilePickerProps extends Pick<AriaAttributes, 'aria-describedby' | 'aria-errormessage' | 'aria-invalid'> {
  accept?: string;
  ariaLabel?: string;
  className?: string;
  description?: ReactNode;
  disabled?: boolean;
  disabledReason?: string;
  files?: readonly File[];
  id?: string;
  label?: ReactNode;
  leadingIcon?: ReactNode;
  loading?: boolean;
  loadingLabel?: ReactNode;
  multiple?: boolean;
  name?: string;
  onFilesChange?: (files: File[]) => void;
  onReset?: () => void;
  required?: boolean;
  resetLabel?: string;
  selectionDisplay?: 'summary' | 'none';
  showReset?: boolean;
  variant?: ButtonVariant;
}
