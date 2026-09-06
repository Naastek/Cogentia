import { Ban, CheckCircle2, Eye, FileSearch, PencilLine, Trash2, type IconComponent } from '../../icons';
import { Button, type ButtonProps } from '../../primitives';

export type OperationButtonKind = 'view' | 'detail' | 'edit' | 'delete' | 'disable' | 'enable';
export type OperationButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

type OperationButtonMeta = {
  icon: IconComponent;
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

export interface OperationButtonProps extends Omit<ButtonProps, 'children' | 'leadingIcon' | 'variant'> {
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
  const resolvedVariant = variant ?? meta.variant ?? 'secondary';

  return (
    <Button
      aria-label={ariaLabel}
      className={`ds-operation-button${className ? ` ${className}` : ''}`}
      leadingIcon={<Icon aria-hidden className="ds-operation-button__icon" />}
      type={type}
      variant={resolvedVariant}
      {...buttonProps}
    >
      {visibleLabel}
    </Button>
  );
}
