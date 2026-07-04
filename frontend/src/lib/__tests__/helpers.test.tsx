import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Can } from '@lib/permission/Can';
import { maskSensitiveValue } from '@lib/permission/mask';
import { setRuntimePermissions, usePermission } from '@lib/permission/usePermission';
import { setRuntimeUser } from '@lib/permission/roles';
import { useMonthCloseLock } from '@lib/month-close/useMonthCloseLock';

const originalFetch = globalThis.fetch;

type FetchInput = Parameters<typeof fetch>[0];

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

/** Resolves `GET /api/month-close/:month` against a fixture of month-close batches. */
function installMonthCloseFetch(batches: Record<string, Record<string, unknown>>) {
  globalThis.fetch = (async (input: FetchInput) => {
    const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
    const match = url.match(/\/month-close\/([^/?]+)/);
    const month = match ? decodeURIComponent(match[1]) : '';
    const batch = batches[month];
    if (!batch) {
      return jsonResponse({ error: { code: 'NOT_FOUND', message: '月结批次不存在。' } }, 404);
    }
    return jsonResponse({ data: batch });
  }) as typeof fetch;
}

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function Probe({ month }: { month: string }) {
  const canEdit = usePermission('product.edit');
  const lock = useMonthCloseLock(month);
  return (
    <div>
      <span>{canEdit ? 'can-edit' : 'cannot-edit'}</span>
      <span>{lock.loading ? 'loading' : lock.locked ? lock.reason : 'open'}</span>
      <span data-testid="lock-flags">{`${lock.locked ? 'locked' : 'unlocked'}:${lock.loading ? 'loading' : 'ready'}`}</span>
    </div>
  );
}

describe('permission and month-close helpers', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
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

  it('reflects the backend lock state for a locked settlement month', async () => {
    setRuntimePermissions(['product.edit']);
    installMonthCloseFetch({
      '2026-05': { settlementMonth: '2026-05', locked: true, status: '已锁账', lockedBy: 'U-DIR-01' }
    });

    render(<Probe month="2026-05" />);

    expect(screen.getByText('can-edit')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('该月已锁账，请通过反结账/调整记录处理')).toBeInTheDocument());
  });

  it('reflects the backend lock state for an unlocked settlement month', async () => {
    setRuntimePermissions(['product.edit']);
    installMonthCloseFetch({
      '2026-06': { settlementMonth: '2026-06', locked: false, status: '待锁账' }
    });

    render(<Probe month="2026-06" />);

    expect(screen.getByText('can-edit')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('open')).toBeInTheDocument());
    expect(screen.getByTestId('lock-flags')).toHaveTextContent('unlocked:ready');
  });

  it('treats a month with no backend batch as unlocked', async () => {
    setRuntimePermissions(['product.edit']);
    installMonthCloseFetch({});

    render(<Probe month="2026-09" />);

    await waitFor(() => expect(screen.getByText('open')).toBeInTheDocument());
    expect(screen.getByTestId('lock-flags')).toHaveTextContent('unlocked:ready');
  });

  it('keeps a newly queried month unlocked while its backend lock state is loading', async () => {
    setRuntimePermissions(['product.edit']);
    const nextMonth = deferredResponse();
    globalThis.fetch = (async (input: FetchInput) => {
      const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
      if (url.includes('/month-close/2026-05')) {
        return jsonResponse({ data: { settlementMonth: '2026-05', locked: true, status: '已锁账' } });
      }
      return nextMonth.promise;
    }) as typeof fetch;

    const { rerender } = render(<Probe month="2026-05" />);
    await waitFor(() => expect(screen.getByTestId('lock-flags')).toHaveTextContent('locked:ready'));

    rerender(<Probe month="2026-06" />);

    expect(screen.getByTestId('lock-flags')).toHaveTextContent('unlocked:loading');
    nextMonth.resolve(jsonResponse({ data: { settlementMonth: '2026-06', locked: false, status: '待锁账' } }));
    await waitFor(() => expect(screen.getByTestId('lock-flags')).toHaveTextContent('unlocked:ready'));
  });
});
