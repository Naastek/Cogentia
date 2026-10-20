import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Can } from '@lib/permission/Can';
import { maskSensitiveValue } from '@lib/permission/mask';
import { setRuntimePermissions } from '@lib/permission/usePermission';
import { setRuntimeUser } from '@lib/permission/roles';

describe('permission helpers', () => {
  afterEach(() => {
    setRuntimeUser(undefined);
    setRuntimePermissions([]);
  });

  it('masks sensitive values by category', () => {
    expect(maskSensitiveValue('amount')).toBe('¥••••');
    expect(maskSensitiveValue('apiKey')).toBe('sk_••••');
    expect(maskSensitiveValue('phone')).toBe('•••-••••-••••');
  });

  it('evaluates Can permission combinations', () => {
    setRuntimePermissions(['product.view', 'export.excel']);
    render(
      <>
        <Can permission="product.view">visible</Can>
        <Can allOf={['product.view', 'product.edit']} fallback="blocked">
          hidden
        </Can>
        <Can anyOf={['quote.create', 'export.excel']}>exportable</Can>
      </>
    );

    expect(screen.getByText('visible')).toBeInTheDocument();
    expect(screen.getByText('blocked')).toBeInTheDocument();
    expect(screen.getByText('exportable')).toBeInTheDocument();
  });

  it('keeps switched-account simulation read-only while preserving read permissions', () => {
    setRuntimeUser({
      id: 'U-PM-01',
      roleId: 'product_manager',
      name: '蔡燕',
      label: '产品经理',
      permissions: ['product.view', 'product.create', 'product.edit', 'cost.edit', 'price.edit'],
      impersonation: { active: true, readOnly: true, actorId: 'U-ADMIN-01', actorName: '王钧宇' },
      source: 'real'
    });

    expect(screen.queryByText('unused')).not.toBeInTheDocument();
    render(
      <>
        <Can permission="product.view">readable</Can>
        <Can permission="product.edit" fallback="write-blocked">
          writable
        </Can>
        <Can anyOf={['cost.edit', 'price.edit']} fallback="financial-blocked">
          financial-writable
        </Can>
      </>
    );

    expect(screen.getByText('readable')).toBeInTheDocument();
    expect(screen.getByText('write-blocked')).toBeInTheDocument();
    expect(screen.getByText('financial-blocked')).toBeInTheDocument();
  });

});
