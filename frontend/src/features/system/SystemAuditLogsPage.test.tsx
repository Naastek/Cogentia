import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { configureApiClient } from '../../api/client';
import { SystemAuditLogsPage } from './SystemAuditLogsPage';
import type { RouteDefinition } from '../../app/routes';

const originalFetch = globalThis.fetch;

const route: RouteDefinition = {
  id: 'system-audit-logs',
  path: '/system/audit-logs',
  title: '操作日志',
  centerId: 'system',
  pageId: 'system-audit-logs',
  releaseStatus: 'released',
  type: 'list',
  permission: 'audit.view',
  allowedRoleIds: ['system_admin']
};

function jsonResponse(payload: unknown) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status: 200 });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

describe('SystemAuditLogsPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('announces page and drawer loading with the shared loading state', async () => {
    const loginRequest = deferred<Response>();
    const actionRequest = deferred<Response>();
    globalThis.fetch = ((input) => {
      const url = String(input);
      if (url.includes('/login-records/jti-1/actions')) {
        return actionRequest.promise;
      }
      if (url.includes('/login-records')) {
        return loginRequest.promise;
      }
      throw new Error(`Unexpected URL ${url}`);
    }) as typeof fetch;

    render(<SystemAuditLogsPage route={route} />);
    expect(await screen.findByText('正在加载登录记录')).toBeInTheDocument();

    loginRequest.resolve(jsonResponse({
      data: [{
        id: 'LOGIN-1',
        at: '2026-07-09T07:59:00.000Z',
        operator: '王钧宇',
        action: 'auth.login',
        account: 'junyu',
        sessionJti: 'jti-1',
        isFailed: false,
        isImpersonated: false,
        pageSummaries: []
      }],
      meta: { total: 1 }
    }));
    await screen.findByText('junyu');

    fireEvent.click(screen.getByRole('row', { name: /junyu.*正常/ }));
    fireEvent.click(screen.getByRole('button', { name: '查看明细' }));
    expect(await screen.findByText('正在加载junyu 的操作明细')).toBeInTheDocument();

    actionRequest.resolve(jsonResponse({ data: [], meta: { total: 0 } }));
    await screen.findByText('暂无会话写操作');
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
              action: '创建货品',
              target: '货品 P-1',
              sessionJti: 'jti-1',
              page: { pageKey: 'product.products', fallbackLabel: '产品列表' },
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
              pageSummaries: [{ pageKey: 'product.products', fallbackLabel: '产品列表', count: 2 }]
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
              action: '编辑货品',
              target: '货品 P-1',
              sessionJti: 'jti-1',
              page: { pageKey: 'product.products', fallbackLabel: '产品列表' },
              payload: { goodsName: '测试货品' }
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

    fireEvent.click(screen.getByRole('row', { name: /junyu.*正常/ }));
    fireEvent.click(screen.getByRole('button', { name: '展开' }));
    expect(screen.getByText('本次登录修改的页面')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '产品列表 x 2' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '产品列表 x 2' }));
    expect(await screen.findByText('创建货品')).toBeInTheDocument();
    expect(screen.getByText('货品 P-1')).toBeInTheDocument();
    expect(document.querySelector('.audit-page__payload')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看记录详情' }));
    expect(document.querySelector('.audit-page__payload')).toHaveClass('ds-scrollarea');
    expect(document.querySelector('.audit-page__payload')).toHaveTextContent('productId');
    fireEvent.click(screen.getByRole('button', { name: '查看记录详情' }));
    expect(document.querySelector('.audit-page__payload')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '操作明细' }));
    await waitFor(() => expect(screen.getByText('编辑货品')).toBeInTheDocument());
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
              action: '编辑货品',
              target: '货品 P-1',
              sessionJti: 'jti-1',
              page: { pageKey: 'product.products', fallbackLabel: '产品列表' },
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
    await screen.findByText('编辑货品');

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

    const fromValue = '2026-07-09';
    const toValue = '2026-07-10';
    const expectedFromDate = new Date(`${fromValue}T00:00:00`);
    expectedFromDate.setHours(0, 0, 0, 0);
    const expectedToDate = new Date(`${toValue}T00:00:00`);
    expectedToDate.setHours(23, 59, 59, 999);

    fireEvent.change(screen.getByRole('button', { name: /开始日期/ }), { target: { value: fromValue } });
    fireEvent.change(screen.getByRole('button', { name: /结束日期/ }), { target: { value: toValue } });

    await waitFor(() => {
      expect(calls.some((url) => {
        const params = new URL(url).searchParams;
        return params.get('from') === expectedFromDate.toISOString() && params.get('to') === expectedToDate.toISOString() && params.get('offset') === '0';
      })).toBe(true);
    });

    const minuteFromDate = new Date(`${fromValue}T16:00:00`);
    minuteFromDate.setSeconds(0, 0);
    const minuteToDate = new Date(`${toValue}T16:05:00`);
    minuteToDate.setSeconds(59, 999);

    fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '16:00' } });
    fireEvent.change(screen.getByLabelText('结束时间'), { target: { value: '16:05' } });

    await waitFor(() => {
      expect(calls.some((url) => {
        const params = new URL(url).searchParams;
        return params.get('from') === minuteFromDate.toISOString() && params.get('to') === minuteToDate.toISOString() && params.get('offset') === '0';
      })).toBe(true);
    });
  });

  it('filters login records by user and resets login pagination', async () => {
    const calls: string[] = [];
    const initialRequest = deferred<Response>();
    onTestFinished(() => initialRequest.resolve(jsonResponse({ data: [], meta: { total: 75 } })));
    let loginRequestCount = 0;
    globalThis.fetch = (async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/login-records')) {
        loginRequestCount += 1;
        if (loginRequestCount === 1) {
          return initialRequest.promise;
        }
        return jsonResponse({ data: [], meta: { total: 75 } });
      }
      throw new Error(`Unexpected URL ${url}`);
    }) as typeof fetch;

    render(<SystemAuditLogsPage route={route} />);
    await waitFor(() => expect(calls.some((url) => url.includes('/login-records'))).toBe(true));
    initialRequest.resolve(jsonResponse({ data: [], meta: { total: 75 } }));
    const nextPageButton = await screen.findByRole('button', { name: '下一页' });
    expect(nextPageButton).toBeEnabled();
    fireEvent.click(nextPageButton);
    await waitFor(() => {
      expect(calls.some((url) => new URL(url).searchParams.get('offset') === '50')).toBe(true);
    });

    fireEvent.change(screen.getByLabelText('用户（姓名或账号）'), { target: { value: 'junyu' } });
    await waitFor(() => {
      expect(calls.some((url) => {
        const params = new URL(url).searchParams;
        return params.get('user') === 'junyu' && params.get('offset') === '0';
      })).toBe(true);
    });
  });

  it('shows an inline error and skips audit requests for invalid time filters', async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/login-records')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      if (url.includes('/audit-logs')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      throw new Error(`Unexpected URL ${url}`);
    }) as typeof fetch;

    render(<SystemAuditLogsPage route={route} />);
    fireEvent.click(screen.getByRole('tab', { name: '操作明细' }));
    await waitFor(() => expect(calls.some((url) => url.includes('/audit-logs'))).toBe(true));

    const auditCallCount = calls.filter((url) => url.includes('/audit-logs')).length;
    fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '16:0x' } });

    expect(await screen.findByText('请输入 HH:mm 格式时间。')).toBeInTheDocument();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(calls.filter((url) => url.includes('/audit-logs'))).toHaveLength(auditCallCount);
  });
});
