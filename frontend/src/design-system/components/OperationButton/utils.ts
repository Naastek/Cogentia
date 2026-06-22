import type { OperationButtonKind } from './Component';

export function getOperationButtonKind(label: string): OperationButtonKind | null {
  const normalized = label.trim();
  if (normalized.startsWith('查看')) {
    return 'view';
  }
  if (normalized.startsWith('详情')) {
    return 'detail';
  }
  if (normalized.startsWith('编辑')) {
    return 'edit';
  }
  if (normalized.startsWith('删除')) {
    return 'delete';
  }
  if (normalized.startsWith('停用')) {
    return 'disable';
  }
  if (normalized.startsWith('启用')) {
    return 'enable';
  }
  return null;
}
