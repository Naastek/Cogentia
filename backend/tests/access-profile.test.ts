import { describe, expect, it } from 'vitest';
import {
  accessCapabilities,
  applyAccessProfile,
  deriveAccessProfile,
  normalizeAccessProfile,
  type AccessProfile
} from '../src/auth/accessProfile.js';

describe('business access profile', () => {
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
    expect(accessCapabilities.map((capability) => capability.id)).toEqual([
      'dashboard',
      'productBase',
      'productCost',
      'productPrice',
      'goods',
      'salesAnalytics',
      'outbound',
      'salesAttribution',
      'salesMonthlyStats',
      'inventory',
      'shops',
      'integrations',
      'contentManagement',
      'contentMetrics',
      'systemUsers',
      'systemRoles',
      'audit'
    ]);
  });
});
