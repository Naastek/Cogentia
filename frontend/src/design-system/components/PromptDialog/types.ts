export interface PromptDialogProps {
  open: boolean;
  title: string;
  description?: string;
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  onConfirm: (value: string) => void;
  onCancel: () => void;
  confirmText?: string;
  cancelText?: string;
  placeholder?: string;
  inputType?: 'text' | 'textarea';
  required?: boolean;
  validate?: (value: string) => string | undefined;
  error?: string;
  risk?: 'normal' | 'danger';
  loading?: boolean;
  cancelDisabled?: boolean;
}
