import { describe, expect, it } from 'vitest';
import { effectivePermissionsForPages, pagePermissionMap } from '../src/auth/pagePermissionMap.js';
import { listPermissions } from '../src/data/seed.js';

describe('page permission suppression map', () => {
  it('keeps mapped page keys well-formed and mapped permissions aligned with seeded permissions', () => {
    const seededPermissions = new Set(listPermissions());
    const allowedFrontendOnlyPermissions = new Set(['dashboard.view']);

    for (const [permission, pageKeys] of Object.entries(pagePermissionMap)) {
      expect(seededPermissions.has(permission) || allowedFrontendOnlyPermissions.has(permission), `Unexpected mapped permission: ${permission}`).toBe(true);
      expect(new Set(pageKeys).size).toBe(pageKeys.length);
      expect(pageKeys).not.toContain('system.permissions');
      for (const pageKey of pageKeys) {
        expect(pageKey).toMatch(/^[a-z0-9-]+\.[a-z0-9-]+$/);
      }
    }
  });

  it('never adds permissions and preserves unmapped permissions plus role.manage', () => {
    const assignedPermissions = ['role.manage', 'sales.import', 'product.view', 'product.field.view'];
    const effective = effectivePermissionsForPages(assignedPermissions, []);

    expect(effective).toEqual(['role.manage', 'sales.import']);
    expect(effective.every((permission) => assignedPermissions.includes(permission))).toBe(true);
    expect(effectivePermissionsForPages(assignedPermissions, null)).toBe(assignedPermissions);
  });
});
