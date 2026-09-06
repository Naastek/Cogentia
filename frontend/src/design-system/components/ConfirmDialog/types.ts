export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  risk?: 'normal' | 'danger';
  confirmText?: string;
  cancelText?: string;
  requireTyping?: string;
  loading?: boolean;
  cancelDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}
