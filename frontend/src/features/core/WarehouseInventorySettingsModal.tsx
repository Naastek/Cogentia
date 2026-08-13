import type { WarehouseRecord } from '../../api/services/inventory';
import { WarehouseTemplateSettingsModal } from './WarehouseTemplateSettingsModal';

export function WarehouseInventorySettingsModal(props: {
  canManage: boolean;
  onClose: () => void;
  onSaved: (warehouse: WarehouseRecord) => void;
  warehouse: WarehouseRecord | null;
}) {
  return <WarehouseTemplateSettingsModal {...props} kind="inventory" />;
}
