import { describe, expect, it } from 'vitest';
import { resolveAccessDecision } from './accessPolicy';

describe('resolveAccessDecision', () => {
  it('requires role, page assignment, and permission together', () => {
    const gate = { permission: 'product.view', allowedRoleIds: ['product_manager'] };
    const page = { centerId: 'product', pageId: 'products' };

    expect(resolveAccessDecision(gate, {
      permissions: ['product.view'],
      user: { roleId: 'supply_chain', visiblePages: ['product.products'] },
      page
    })).toMatchObject({ allowed: false, reason: 'role' });

    expect(resolveAccessDecision(gate, {
      permissions: ['product.view'],
      user: { roleId: 'product_manager', visiblePages: ['workbench.workbench'] },
      page
    })).toMatchObject({ allowed: false, reason: 'page' });

    expect(resolveAccessDecision(gate, {
      permissions: [],
      user: { roleId: 'product_manager', visiblePages: ['product.products'] },
      page
    })).toMatchObject({ allowed: false, reason: 'permission' });

    expect(resolveAccessDecision(gate, {
      permissions: ['product.view'],
      user: { roleId: 'product_manager', visiblePages: ['product.products'] },
      page
    })).toEqual({ allowed: true });
  });
});
