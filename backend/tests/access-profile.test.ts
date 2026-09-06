import { describe, expect, it } from 'vitest';
import { effectivePermissionsForPages } from '../src/auth/pagePermissionMap.js';
import {
  accessCapabilities,
  applyAccessProfile,
  deriveAccessProfile,
  normalizeAccessProfile,
  type AccessProfile
} from '../src/auth/accessProfile.js';

describe('business access profile', () => {
  it('separates API management from fields and revokes fields with their entry', () => {
    expect(applyAccessProfile([], { integrations: 'manage' }).permissions).toEqual(['api.manage', 'api.view']);
    const permissions = ['api.view', 'api.manage', 'api.salesAmount.field.view', 'api.inventoryValue.field.view'];
    expect(applyAccessProfile(permissions, { integrations: 'none' }).permissions).toEqual([]);
    expect(applyAccessProfile(permissions, { integrations: 'read' }).permissions).toEqual([
      'api.inventoryValue.field.view', 'api.salesAmount.field.view', 'api.view'
    ]);
  });
  it('does not project reconciliation grants into volume, quote, or import pages', () => {
    const permissions = ['outbound.view', 'outbound.import', 'quote.view', 'quote.field.view',
      'reconciliation.view', 'reconciliation.amount.field.view', 'reconciliation.edit'];
    expect(effectivePermissionsForPages(permissions, ['sales.sales-reconciliation'])).toEqual([
      'reconciliation.view', 'reconciliation.amount.field.view', 'reconciliation.edit'
    ]);
    expect(effectivePermissionsForPages(permissions, ['sales.sales-volume'])).toEqual(['outbound.view', 'outbound.import']);
  });

  it('preserves partial existing grants and page restrictions when saving unrelated capabilities', () => {
    const permissions = ['quote.view', 'quote.edit', 'content.view', 'content.manage', 'dashboard.view'];
    const result = applyAccessProfile(permissions, deriveAccessProfile(permissions), ['sales.sales-quotes']);
    expect(result.permissions).toEqual([...permissions].sort());
    expect(result.visiblePages).toEqual(['sales.sales-quotes']);
    const partial = applyAccessProfile(permissions, { dashboard: 'none' });
    expect(partial.permissions).toContain('quote.edit');
    expect(partial.permissions).not.toContain('dashboard.view');
  });

  it('normalizes reconciliation dependencies and can revoke the full page explicitly', () => {
    expect(normalizeAccessProfile({ reconciliationEdit: 'manage' }).reconciliation).toBe('read');
    const permissions = ['reconciliation.view', 'reconciliation.edit', 'reconciliation.amount.field.view'];
    expect(applyAccessProfile(permissions, { reconciliation: 'none', reconciliationSource: 'none', reconciliationAmounts: 'none',
      reconciliationEdit: 'none', reconciliationSettings: 'none', reconciliationExport: 'none' }).permissions).toEqual([]);
  });

  it('grants a full reconciliation page without quote, import, or global export privileges', () => {
    const result = applyAccessProfile([], { reconciliation: 'read', reconciliationSource: 'read', reconciliationAmounts: 'read',
      reconciliationEdit: 'manage', reconciliationSettings: 'manage', reconciliationExport: 'manage' });
    expect(result.permissions).toEqual(['reconciliation.amount.field.view', 'reconciliation.edit',
      'reconciliation.export', 'reconciliation.settings.manage', 'reconciliation.source.field.view', 'reconciliation.view']);
  });
  it('projects product-manager business levels into the required atomic permissions', () => {
    const profile: AccessProfile = {
      dashboard: 'read',
      productBase: 'manage',
      productCost: 'manage',
      productPrice: 'manage',
      goods: 'read',
      salesAnalytics: 'read',
      outbound: 'read'
    };

    const result = applyAccessProfile(['quote.view'], profile);

    expect(result.permissions).toEqual(expect.arrayContaining([
      'dashboard.view',
      'product.view',
      'product.create',
      'product.edit',
      'cost.field.view',
      'price.field.view',
      'cost.edit',
      'price.edit',
      'salesUnit.view',
      'sales.view',
      'outbound.view',
      'quote.view'
    ]));
    expect(result.permissions).not.toContain('salesUnit.edit');
    expect(result.permissions).not.toContain('outbound.import');
    expect(result.visiblePages).toBeNull();
  });

  it('preserves permissions outside the business matrix while replacing managed permissions', () => {
    const result = applyAccessProfile(
      ['dashboard.view', 'salesUnit.edit', 'integration.view'],
      { dashboard: 'read', goods: 'read' }
    );

    expect(result.permissions).toEqual(expect.arrayContaining([
      'dashboard.view',
      'salesUnit.view',
      'integration.view'
    ]));
    expect(result.permissions).not.toContain('salesUnit.edit');
  });

  it('normalizes dependent capabilities so cost and price access cannot exist without product access', () => {
    expect(normalizeAccessProfile({
      productBase: 'none',
      productCost: 'read',
      productPrice: 'manage'
    })).toMatchObject({
      productBase: 'read',
      productCost: 'read',
      productPrice: 'manage'
    });
  });

  it('derives the strongest supported business level from legacy role permissions', () => {
    const profile = deriveAccessProfile([
      'dashboard.view',
      'product.view',
      'product.field.view',
      'cost.edit',
      'salesUnit.view',
      'outbound.view',
      'outbound.import'
    ]);

    expect(profile).toMatchObject({
      dashboard: 'read',
      productBase: 'read',
      productCost: 'manage',
      goods: 'read',
      outbound: 'manage'
    });
  });

  it('keeps sensitive content metrics independent from ordinary content access', () => {
    const result = applyAccessProfile([], { contentManagement: 'read', contentMetrics: 'none' });

    expect(result.permissions).toContain('content.view');
    expect(result.permissions).not.toContain('content.metrics.field.view');
    expect(deriveAccessProfile(['content.view', 'content.metrics.field.view'])).toMatchObject({
      contentManagement: 'read',
      contentMetrics: 'read'
    });
  });

  it('keeps the matrix limited to released business capabilities', () => {
    expect(accessCapabilities.map((capability) => capability.id)).toEqual(expect.arrayContaining([
      'dashboard', 'profit', 'performance', 'productBase', 'goods', 'outbound',
      'reconciliation', 'reconciliationSource', 'reconciliationAmounts', 'reconciliationEdit', 'reconciliationSettings', 'reconciliationExport',
      'salesExceptions', 'salesRefunds', 'salesAttribution', 'salesMonthlyStats', 'quotes',
      'inventory', 'shops', 'contentManagement', 'integrations', 'systemUsers', 'systemRoles', 'audit'
    ]));
  });
});
