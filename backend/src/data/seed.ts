import { defaultRoleTemplates } from '../auth/defaultRoleTemplates.js';
import { canonicalPermissions } from '../auth/permissionCatalog.js';

export { canonicalPermissions } from '../auth/permissionCatalog.js';

export interface ProductRecord {
  productId: string;
  productCode: string;
  productName: string;
  brandName?: string;
  specification: string;
  category: string;
  unit: string;
  lifecycleStage: string;
  productOwner: string;
  productNote?: string;
  status: string;
  archivedAt?: string;
  archivedBy?: string;
  archiveReason?: string;
  createdAt?: string;
  updatedAt?: string;
  canHardDelete?: boolean;
  deleteMode?: 'archived' | 'hard_deleted';
  hasReferences?: boolean;
}

export interface ProductRelationRecord {
  relationId: string;
  productId: string;
  relatedProductId: string;
  relatedProductCode: string;
  relatedProductName: string;
  relatedSpecification: string;
}

export interface VersionRecord {
  id: string;
  versionNo: string;
  status: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  changeReason: string;
  snapshot: Record<string, unknown>;
}

export interface ProductDetailRecord {
  product: ProductRecord;
  costVersions: VersionRecord[];
  priceVersions: VersionRecord[];
  relatedSalesUnits: Array<Record<string, unknown>>;
  productRelations: ProductRelationRecord[];
  inventoryByWarehouse: Array<Record<string, unknown>>;
}

export interface RoleRecord {
  id: string;
  label: string;
  code: string;
  name: string;
  permissions: string[];
  accessProfile?: Record<string, 'none' | 'read' | 'manage'>;
}
// Permission discovery and default templates are intentionally separate from
// stored roles. Seed startup inserts only missing rows and never overwrites a
// production role's customized authorization.
export const roles: RoleRecord[] = defaultRoleTemplates.map(({ id, label, code, permissions }) => ({
  id,
  label,
  code,
  name: label,
  permissions: [...permissions]
}));

export function listPermissions() {
  return canonicalPermissions;
}
