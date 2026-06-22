export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  risk?: 'normal' | 'danger';
  confirmText?: string;
  requireTyping?: string;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}
