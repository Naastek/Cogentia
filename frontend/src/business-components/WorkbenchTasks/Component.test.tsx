import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import type { WorkbenchTask } from '../../api/services/workbenchTasks';
import { WorkbenchTasks } from './Component';

const originalFetch = globalThis.fetch;

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' }, status: 200 });
}

function task(overrides: Partial<WorkbenchTask> = {}): WorkbenchTask {
  return {
    kind: 'reconciliation_waiting_platform',
    title: '待补平台订单',
    objectType: 'sales_order',
    unit: 'orders',
    reason: '仓库出库已有记录，等待平台订单匹配。',
    count: 2,
    status: 'available',
    scope: { dateBasis: 'settlement_month', period: '2026-08', allowedFilters: ['month', 'state'], filters: { month: '2026-08', state: 'waiting_platform' } },
    deepLink: '/sales/exceptions?month=2026-08&state=waiting_platform',
    ...overrides
  };
}

describe('WorkbenchTasks', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('shows at most three actionable queues, keeps unavailable sources visible, and expands the remaining actions', async () => {
    const onNavigate = vi.fn();
    globalThis.fetch = vi.fn(async () => jsonResponse({
      month: '2026-08',
      tasks: [
        task(),
        task({ kind: 'reconciliation_waiting_outbound', title: '待补仓库出库', deepLink: '/sales/exceptions?state=waiting_outbound' }),
        task({ kind: 'sales_price_missing', title: '销售金额依据缺失', deepLink: '/sales/exceptions?state=price_missing' }),
        task({ kind: 'goods_correction_pending', title: '待校正货品', objectType: 'goods', unit: 'goods', deepLink: '/goods?workspace=pending' }),
        task({ kind: 'content_identity_pending', title: '待确认内容映射', objectType: 'content_video', unit: 'videos', count: 0, status: 'empty', scope: { dateBasis: 'content_identity_status', period: null, allowedFilters: ['identityStatus'], filters: { identityStatus: 'pending' } }, deepLink: '/content/videos?identityStatus=pending' }),
        task({ kind: 'warehouse_snapshot_missing', title: '缺少库存快照的仓库', objectType: 'warehouse', unit: 'warehouses', count: null, status: 'error', reason: '库存快照来源暂时不可用。', scope: { dateBasis: 'current_warehouse_snapshot', period: null, allowedFilters: ['workspace'], filters: { workspace: 'warehouses' } }, deepLink: '/inventory?workspace=warehouses&snapshot=missing' })
      ]
    })) as typeof fetch;

    render(<WorkbenchTasks month="2026-08" onNavigate={onNavigate} />);

    expect(await screen.findByText('待补平台订单')).toBeInTheDocument();
    expect(screen.getByText('待补仓库出库')).toBeInTheDocument();
    expect(screen.getByText('销售金额依据缺失')).toBeInTheDocument();
    expect(screen.queryByText('待校正货品')).not.toBeInTheDocument();
    expect(screen.queryByText('待确认内容映射')).not.toBeInTheDocument();
    expect(screen.getByText('部分待办来源不可用')).toBeInTheDocument();
    expect(screen.getByText(/库存快照来源暂时不可用/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '待办' }).closest('.bc-workbench-tasks')).not.toHaveAttribute('data-expanded');
    expect(screen.queryByText('销售处理')).not.toBeInTheDocument();
    expect(screen.queryByText('结算月 2026-08')).not.toBeInTheDocument();
    expect(screen.queryByText('待处理')).not.toBeInTheDocument();
    const primaryTaskLink = screen.getByRole('link', { name: /去处理 待补平台订单/ });
    expect(primaryTaskLink.closest('.bc-workbench-tasks__item-actions')).toHaveTextContent('2单');
    fireEvent.click(primaryTaskLink);
    expect(onNavigate).toHaveBeenCalledWith('/sales/exceptions?month=2026-08&state=waiting_platform');
    fireEvent.click(screen.getByRole('button', { name: '展开全部 4 个待办队列' }));
    expect(screen.getByText('待校正货品')).toBeInTheDocument();
    expect(screen.queryByText('待确认内容映射')).not.toBeInTheDocument();
    expect(screen.getByText('部分待办来源不可用')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '待办' }).closest('.bc-workbench-tasks')).toHaveAttribute('data-expanded', 'true');
    expect(screen.getByRole('button', { name: '收起待办队列' })).toHaveAttribute('aria-expanded', 'true');
  });

  it.each([false, true])('never claims zero work when a source is unknown (with empty queue: %s)', async (includeEmpty) => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ month: null, tasks: [
      task({ count: null, status: 'error', reason: '订单来源暂时不可用。' }),
      ...(includeEmpty ? [task({ kind: 'goods_correction_pending', count: 0, status: 'empty' })] : [])
    ] })) as typeof fetch;
    render(<WorkbenchTasks />);
    expect(await screen.findByText('待办尚未全部确认')).toBeInTheDocument();
    expect(screen.queryByText('当前没有待办')).not.toBeInTheDocument();
    expect(screen.getByText('部分待办来源不可用')).toBeInTheDocument();
  });

  it('shows all-month sales coverage once without repeating per-row metadata', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ month: null, tasks: [task({ scope: { dateBasis: 'settlement_month', period: null, allowedFilters: ['state'], filters: { state: 'waiting_platform' } } })] })) as typeof fetch;
    render(<WorkbenchTasks />);
    expect(await screen.findByText(/销售待办：全部结算月/)).toBeInTheDocument();
    expect(screen.getAllByText(/销售待办：全部结算月/)).toHaveLength(1);
  });

  it('provides an expand control for two mobile-visible queues without changing the desktop default rows', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ month: '2026-08', tasks: [task(), task({ kind: 'goods_correction_pending', title: '待校正货品', objectType: 'goods', unit: 'goods', deepLink: '/goods?workspace=pending' })] })) as typeof fetch;
    render(<WorkbenchTasks />);
    expect(await screen.findByText('待校正货品')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开全部 2 个待办队列' })).toBeInTheDocument();
  });

  it('does not fetch when dashboard rendering is disabled and replaces a stale month response', async () => {
    let resolveFirst: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input).includes('month=2026-08')) return new Promise<Response>((resolve) => { resolveFirst = resolve; });
      return Promise.resolve(jsonResponse({
        month: '2026-09',
        tasks: [task({
          title: '九月待补平台订单',
          scope: { dateBasis: 'settlement_month', period: '2026-09', allowedFilters: ['month', 'state'], filters: { month: '2026-09', state: 'waiting_platform' } }
        })]
      }));
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const view = render(<WorkbenchTasks enabled={false} month="2026-08" />);
    expect(fetchMock).not.toHaveBeenCalled();
    view.rerender(<WorkbenchTasks month="2026-08" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    view.rerender(<WorkbenchTasks month="2026-09" />);
    expect(await screen.findByText('九月待补平台订单')).toBeInTheDocument();
    resolveFirst?.(jsonResponse({ month: '2026-08', tasks: [task({ title: '八月过期结果' })] }));
    await waitFor(() => expect(screen.queryByText('八月过期结果')).not.toBeInTheDocument());
  });

  it('shows a retryable error for a failed aggregate request', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('network unavailable'); }) as typeof fetch;
    render(<WorkbenchTasks />);
    expect(await screen.findByText('工作台待办暂时无法加载，请稍后重试。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });
});
