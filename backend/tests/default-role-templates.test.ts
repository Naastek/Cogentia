import { describe, expect, it } from 'vitest';
import { defaultRoleTemplates } from '../src/auth/defaultRoleTemplates.js';
import { canonicalPermissions } from '../src/auth/permissionCatalog.js';
import { missingPermissionDependencies, pagePermissionMap, permissionMetadata, permissionDependencies } from '../src/auth/pagePermissionMap.js';
import { roles } from '../src/data/seed.js';

describe('default role templates', () => {
  it('uses one unique, catalog-backed, dependency-complete template per default role', () => {
    expect(defaultRoleTemplates.map((template) => template.id)).toEqual([
      'product_manager',
      'ecommerce_manager',
      'sales',
      'sales_assistant',
      'marketing_manager',
      'supply_chain',
      'supervisor',
      'finance',
      'human_resources',
      'system_admin'
    ]);
    expect(new Set(defaultRoleTemplates.map((template) => template.label)).size).toBe(defaultRoleTemplates.length);
    expect(new Set(defaultRoleTemplates.map((template) => template.code)).size).toBe(defaultRoleTemplates.length);

    for (const template of defaultRoleTemplates) {
      expect(template.description).not.toHaveLength(0);
      expect(new Set(template.permissions).size).toBe(template.permissions.length);
      expect(template.permissions.every((permission) => canonicalPermissions.includes(permission as typeof canonicalPermissions[number]))).toBe(true);
      expect(missingPermissionDependencies(template.permissions)).toEqual([]);
    }
  });

  it('keeps sensitive and irreversible grants out of the conservative default roles', () => {
    const byId = new Map(defaultRoleTemplates.map((template) => [template.id, template]));
    const salesAssistant = byId.get('sales_assistant')!;
    const marketing = byId.get('marketing_manager')!;
    const supervisor = byId.get('supervisor')!;
    const finance = byId.get('finance')!;

    expect(salesAssistant.permissions).toEqual(expect.arrayContaining(['reconciliation.view', 'reconciliation.edit', 'salesRefund.manage']));
    expect(salesAssistant.permissions).not.toEqual(expect.arrayContaining([
      'reconciliation.source.field.view', 'reconciliation.amount.field.view', 'reconciliation.settings.manage',
      'reconciliation.export', 'salesRefund.approve', 'dealerPrice.manage'
    ]));
    expect(marketing.permissions).not.toEqual(expect.arrayContaining(['api.view', 'profit.view']));
    expect(supervisor.permissions.some((permission) => permission.endsWith('.field.view'))).toBe(false);
    expect(supervisor.permissions).not.toContain('export.excel');
    expect(finance.permissions).toEqual(expect.arrayContaining([
      'reconciliation.amount.field.view', 'reconciliation.edit', 'reconciliation.export',
      'salesData.view', 'salesRefund.manage', 'salesRefund.approve'
    ]));
    expect(finance.permissions).not.toContain('sales.import');
  });

  it('retires month-close writes while retaining historical read permissions and metadata', () => {
    expect(canonicalPermissions).not.toContain('monthClose.lock');
    expect(canonicalPermissions).toContain('monthClose.view');
    expect(pagePermissionMap).not.toHaveProperty('monthClose.lock');
    expect(permissionMetadata).not.toHaveProperty('monthClose.lock');
    expect(permissionDependencies).not.toHaveProperty('monthClose.lock');
    expect(pagePermissionMap['monthClose.view']).toContain('month-close.month-close');
    for (const role of defaultRoleTemplates) expect(role.permissions).not.toContain('monthClose.lock');
    expect(defaultRoleTemplates.find(role => role.id === 'finance')?.permissions).toContain('monthClose.view');
  });

  it('derives seed roles from the templates without personal names', () => {
    expect(roles).toEqual(defaultRoleTemplates.map(({ id, label, code, permissions }) => ({
      id,
      label,
      code,
      name: label,
      permissions
    })));
    expect(roles.find((role) => role.id === 'system_admin')?.permissions).toEqual([...canonicalPermissions]);
  });

  it('limits human resources to assessment viewing, confirmed printing and monthly deadlines', () => {
    expect(roles.find((role) => role.id === 'human_resources')).toMatchObject({
      label: '人事', code: 'HR',
      permissions: ['assessment.view', 'assessment.viewAll', 'assessment.confirmation.manage']
    });
  });
});
