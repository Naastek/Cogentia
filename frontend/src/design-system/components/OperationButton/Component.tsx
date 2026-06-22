import type { ButtonHTMLAttributes } from 'react';
import { Ban, CheckCircle2, Eye, FileSearch, PencilLine, Trash2, type LucideIcon } from 'lucide-react';

export type OperationButtonKind = 'view' | 'detail' | 'edit' | 'delete' | 'disable' | 'enable';
export type OperationButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

type OperationButtonMeta = {
  icon: LucideIcon;
  label: string;
  variant?: OperationButtonVariant;
};

const operationButtonMeta: Record<OperationButtonKind, OperationButtonMeta> = {
  view: { icon: Eye, label: '查看' },
  detail: { icon: FileSearch, label: '详情' },
  edit: { icon: PencilLine, label: '编辑' },
  delete: { icon: Trash2, label: '删除', variant: 'danger' },
  disable: { icon: Ban, label: '停用' },
  enable: { icon: CheckCircle2, label: '启用' }
};

export interface OperationButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  kind: OperationButtonKind;
  label?: string;
  ariaLabel?: string;
  variant?: OperationButtonVariant;
}

export function OperationButton({
  kind,
  label,
  ariaLabel,
  variant,
  className,
  type = 'button',
  ...buttonProps
}: OperationButtonProps) {
  const meta = operationButtonMeta[kind];
  const Icon = meta.icon;
  const visibleLabel = label ?? meta.label;
  const resolvedVariant = variant === 'ghost' ? 'secondary' : variant ?? meta.variant ?? 'secondary';
  const variantClass = resolvedVariant === 'secondary' ? '' : ` ds-button--${resolvedVariant}`;

  return (
    <button
      aria-label={ariaLabel}
      className={`ds-button ds-operation-button${variantClass}${className ? ` ${className}` : ''}`}
      type={type}
      {...buttonProps}
    >
      <Icon aria-hidden className="ds-operation-button__icon" />
      <span>{visibleLabel}</span>
    </button>
  );
}
