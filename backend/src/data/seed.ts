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

const allReadPermissions = [
  'dashboard.view',
  'product.view',
  'product.field.view',
  'cost.field.view',
  'price.field.view',
  'salesUnit.view',
  'quote.view',
  'quote.field.view',
  'sales.view',
  'salesData.view',
  'outbound.view',
  'reconciliation.view',
  'reconciliation.source.field.view',
  'reconciliation.amount.field.view',
  'sales.attribution.view',
  'salesMonthlyStats.view',
  'customer.view',
  'inventory.view',
  'profit.view',
  'profit.field.view',
  'performance.view',
  'monthClose.view',
  'integration.view',
  'api.view',
  'content.view',
  'content.metrics.field.view'
];

const writePermissions = [
  'product.create',
  'product.edit',
  'cost.edit',
  'price.edit',
  'salesUnit.edit',
  'inventory.manage',
  'quote.create',
  'quote.edit',
  'quote.void',
  'profit.expense.edit',
  'sales.import',
  'salesData.import',
  'outbound.import',
  'reconciliation.edit',
  'reconciliation.settings.manage',
  'reconciliation.export',
  'dealerPrice.manage',
  'salesRefund.manage',
  'salesRefund.approve',
  'salesException.manage',
  'sales.rule.manage',
  'sales.attribution.manage',
  'salesMonthlyStats.manage',
  'monthClose.lock',
  'performance.edit',
  'commission.preview',
  'integration.manage',
  'content.manage',
  'content.sync.manage'
];
const adminPermissions = [...allReadPermissions, ...writePermissions, 'export.excel', 'system.view'];
const systemAdminPermissions = ['user.manage', 'role.manage', 'audit.view', 'platformShop.manage', 'integration.credentials.manage', 'api.manage', 'api.salesAmount.field.view', 'api.inventoryValue.field.view'];

// Permission discovery is intentionally independent from role assignment. New
// permissions must be visible in role management without mutating any existing
// production role during seed startup.
export const canonicalPermissions = Array.from(
  new Set([...allReadPermissions, ...writePermissions, ...systemAdminPermissions, 'export.excel', 'system.view'])
).sort();

export const roles: RoleRecord[] = [
  { id: 'product_manager', label: '产品经理', code: 'PM', name: '蔡燕', permissions: ['dashboard.view', 'product.view', 'cost.field.view', 'price.field.view', 'product.create', 'product.edit', 'cost.edit', 'price.edit', 'salesUnit.view', 'sales.view', 'outbound.view'] },
  { id: 'ecommerce_manager', label: '电商经理', code: 'ECM', name: '陈君权', permissions: ['dashboard.view', 'sales.view', 'sales.rule.manage', 'quote.view', 'quote.field.view', 'quote.create', 'quote.edit', 'profit.view', 'performance.view', 'salesUnit.view', 'salesUnit.edit', 'platformShop.manage', 'outbound.view', 'integration.view', 'integration.manage', 'content.view', 'content.metrics.field.view', 'content.manage', 'content.sync.manage', 'salesMonthlyStats.view', 'salesMonthlyStats.manage'] },
  { id: 'sales', label: '销售', code: 'SALES', name: '陈秉宏', permissions: ['dashboard.view', 'sales.view', 'sales.attribution.view', 'customer.view', 'quote.view', 'salesMonthlyStats.view'] },
  { id: 'sales_assistant', label: '销售助理', code: 'SA', name: '王娇娇', permissions: ['reconciliation.view', 'reconciliation.source.field.view', 'reconciliation.amount.field.view', 'reconciliation.edit', 'reconciliation.settings.manage', 'reconciliation.export', 'dashboard.view', 'sales.view', 'salesData.view', 'salesData.import', 'outbound.view', 'outbound.import', 'sales.attribution.view', 'sales.attribution.manage', 'monthClose.view', 'monthClose.lock', 'dealerPrice.manage', 'salesRefund.manage', 'salesRefund.approve', 'salesException.manage', 'quote.view', 'salesUnit.view', 'salesMonthlyStats.view', 'salesMonthlyStats.manage'] },
  { id: 'marketing_manager', label: '市场经理', code: 'MKT', name: '黄诗敏', permissions: ['dashboard.view', 'quote.view', 'profit.view', 'performance.view', 'api.view', 'content.view', 'content.metrics.field.view', 'content.manage', 'content.sync.manage', 'salesMonthlyStats.view'] },
  { id: 'supply_chain', label: '供应链经理', code: 'SCM', name: '刘晓阳', permissions: ['dashboard.view', 'product.view', 'cost.field.view', 'inventory.view', 'inventory.manage', 'outbound.view', 'monthClose.view', 'salesUnit.view'] },
  { id: 'supervisor', label: '主管', code: 'SUP', name: '梁潘', permissions: [...allReadPermissions, 'export.excel'] },
  { id: 'finance', label: '财务', code: 'FIN', name: 'Tina', permissions: ['dashboard.view', 'sales.view', 'sales.attribution.view', 'inventory.view', 'profit.view', 'profit.field.view', 'performance.view', 'monthClose.view', 'profit.expense.edit', 'sales.import', 'commission.preview', 'export.excel', 'salesMonthlyStats.view', 'salesMonthlyStats.manage'] },
  { id: 'system_admin', label: '系统管理员', code: 'ADMIN', name: '王钧宇', permissions: [...adminPermissions, ...systemAdminPermissions] }
];

export function listPermissions() {
  return canonicalPermissions;
}
