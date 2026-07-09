import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { SystemAuditLogsPage } from './SystemAuditLogsPage';
import type { RouteDefinition } from '../../app/routes';

const originalFetch = globalThis.fetch;

const route: RouteDefinition = {
  id: 'system-audit-logs',
  path: '/system/audit-logs',
  title: '审计日志',
  centerId: 'system',
  pageId: 'system-audit-logs',
  type: 'list',
  permission: 'audit.view'
};

function jsonResponse(payload: unknown) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status: 200 });
}

describe('SystemAuditLogsPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('renders login records, page chips, action details and the full audit view', async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.includes('/login-records/jti-1/actions')) {
        return jsonResponse({
          data: [
            {
              id: 'AUDIT-1',
              at: '2026-07-09T08:00:00.000Z',
              operator: '王钧宇',
              action: '创建产品',
              target: '产品 P-1',
              sessionJti: 'jti-1',
              page: { pageKey: 'product.products', fallbackLabel: '产品中心' },
              payload: { productId: 'P-1' }
            }
          ],
          meta: { total: 1 }
        });
      }
      if (url.includes('/login-records')) {
        return jsonResponse({
          data: [
            {
              id: 'LOGIN-1',
              at: '2026-07-09T07:59:00.000Z',
              operator: '王钧宇',
              action: 'auth.login',
              account: 'junyu',
              ip: '127.0.0.1',
              sessionJti: 'jti-1',
              sessionType: 'normal',
              sessionTypeLabel: '正常登录',
              isFailed: false,
              isImpersonated: false,
              pageSummaries: [{ pageKey: 'product.products', fallbackLabel: '产品中心', count: 2 }]
            },
            {
              id: 'LOGIN-2',
              at: '2026-07-09T08:03:00.000Z',
              operator: '王钧宇',
              action: 'auth.exit-switch',
              account: 'caiyan',
              ip: '127.0.0.2',
              sessionJti: 'jti-restored',
              sessionType: 'exit-switch',
              sessionTypeLabel: '退出切换(恢复会话)',
              isFailed: false,
              isImpersonated: false,
              pageSummaries: []
            }
          ],
          meta: { total: 2 }
        });
      }
      if (url.includes('/audit-logs')) {
        return jsonResponse({
          data: [
            {
              id: 'AUDIT-2',
              at: '2026-07-09T08:01:00.000Z',
              operator: '王钧宇',
              action: '编辑产品',
              target: '产品 P-1',
              sessionJti: 'jti-1',
              page: { pageKey: 'product.products', fallbackLabel: '产品中心' },
              payload: { productName: '测试产品' }
            }
          ],
          meta: { total: 1 }
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    }) as typeof fetch;

    render(<SystemAuditLogsPage route={route} />);

    expect(await screen.findByText('junyu')).toBeInTheDocument();
    expect(screen.getByText('127.0.0.1')).toBeInTheDocument();
    expect(screen.getByText('正常')).toBeInTheDocument();
    expect(screen.getByText('恢复')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: '展开' })[0]);
    expect(screen.getByText('本次登录修改的页面')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '产品列表 x 2' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '产品列表 x 2' }));
    expect(await screen.findByText('创建产品')).toBeInTheDocument();
    expect(screen.getByText('产品 P-1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '操作明细' }));
    await waitFor(() => expect(screen.getByText('编辑产品')).toBeInTheDocument());
  });

  it('normalizes audit datetime filters and resets audit pagination when filters change', async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/login-records')) {
        return jsonResponse({
          data: [
            {
              id: 'LOGIN-1',
              at: '2026-07-09T07:59:00.000Z',
              operator: '王钧宇',
              action: 'auth.login',
              account: 'junyu',
              sessionJti: 'jti-1',
              isFailed: false,
              isImpersonated: false,
              pageSummaries: []
            }
          ],
          meta: { total: 1 }
        });
      }
      if (url.includes('/audit-logs')) {
        return jsonResponse({
          data: [
            {
              id: 'AUDIT-1',
              at: '2026-07-09T08:01:00.000Z',
              operator: '王钧宇',
              action: '编辑产品',
              target: '产品 P-1',
              sessionJti: 'jti-1',
              page: { pageKey: 'product.products', fallbackLabel: '产品中心' },
              payload: {}
            }
          ],
          meta: { total: 75 }
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    }) as typeof fetch;

    render(<SystemAuditLogsPage route={route} />);
    fireEvent.click(screen.getByRole('tab', { name: '操作明细' }));
    await screen.findByText('编辑产品');

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => {
      expect(calls.some((url) => new URL(url).searchParams.get('offset') === '50')).toBe(true);
    });

    fireEvent.change(screen.getByLabelText('操作人'), { target: { value: '王钧宇' } });
    await waitFor(() => {
      expect(calls.some((url) => {
        const params = new URL(url).searchParams;
        return params.get('operator') === '王钧宇' && params.get('offset') === '0';
      })).toBe(true);
    });

    const fromValue = '2026-07-09T16:00';
    const toValue = '2026-07-09T16:05';
    const expectedFrom = new Date(fromValue).toISOString();
    const expectedToDate = new Date(toValue);
    expectedToDate.setSeconds(59, 999);

    fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: fromValue } });
    fireEvent.change(screen.getByLabelText('结束时间'), { target: { value: toValue } });

    await waitFor(() => {
      expect(calls.some((url) => {
        const params = new URL(url).searchParams;
        return params.get('from') === expectedFrom && params.get('to') === expectedToDate.toISOString() && params.get('offset') === '0';
      })).toBe(true);
    });
  });
});
