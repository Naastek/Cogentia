import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { OutboundDashboardPage } from './OutboundDashboardPage';

const history = vi.hoisted(() => ({ restored: [] as string[], restoredSourceFiles: [] as string[] }));
vi.mock('./OutboundImportPage', () => ({
  OutboundImportWorkspace: ({ restoreBatchId, restoreSourceFileId, onStateChange, onConfirmed }: {
    restoreBatchId: string;
    restoreSourceFileId?: string;
    onStateChange?: (state: { batchId: string | null; sourceFilename: string; pending: boolean; busy: boolean }) => void;
    onConfirmed: (preview: { batchId: string; period: { start: string; end: string } }) => void;
  }) => {
    useEffect(() => {
      history.restored.push(restoreBatchId);
      if (restoreSourceFileId) history.restoredSourceFiles.push(restoreSourceFileId);
      if (restoreBatchId) onStateChange?.({ batchId: restoreBatchId, sourceFilename: '本地验收-待确认.xlsx', pending: true, busy: false });
    }, [restoreBatchId, restoreSourceFileId, onStateChange]);
    return <>
      <button onClick={() => onStateChange?.({ batchId: 'OBI-RECOVER', sourceFilename: '本地验收-待确认.xlsx', pending: true, busy: false })}>生成待确认检查结果</button>
      <button onClick={() => onStateChange?.({ batchId: null, sourceFilename: '本地验收-处理中.xlsx', pending: true, busy: true })}>开始检查</button>
      <button onClick={() => onConfirmed({ batchId: 'OBI-RECOVER', period: { start: '2026-09-01', end: '2026-09-06' } })}>测试确认成功</button>
    </>;
  }
}));
const originalFetch = globalThis.fetch;
type PendingBatch = {
  batchId: string;
  status: 'previewed';
  sourceFilename: string;
  warehouseId: string;
  warehouseName: string;
  periodStart: string | null;
  periodEnd: string | null;
  rowCount: number;
  createdAt: string;
};

function pendingBatch(batchId: string, sourceFilename: string, warehouseName: string, periodStart = '2026-09-01', periodEnd = '2026-09-06'): PendingBatch {
  return {
    batchId,
    status: 'previewed',
    sourceFilename,
    warehouseId: `WH-${batchId}`,
    warehouseName,
    periodStart,
    periodEnd,
    rowCount: 12,
    createdAt: '2026-09-06T08:00:00.000Z'
  };
}

beforeEach(() => {
  window.history.replaceState({}, '', '/sales/volume');
  configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  setRuntimePermissions(['inventory.manage', 'inventory.view']);
  history.restored = [];
  history.restoredSourceFiles = [];
  globalThis.fetch = vi.fn(async (input) => {
    const url = String(input);
    const data = url.includes('/outbound-import/pending') ? { batches: [], total: 0 }
      : url.includes('/outbound-dashboard/filters') ? { warehouses: [], shops: [], products: [], salesUnits: [] }
      : url.includes('/outbound-dashboard/summary') ? { totalQuantity: 0, goodsCount: 0, shopsCount: 0, warehousesCount: 0 }
        : [];
    return new Response(JSON.stringify({ data, meta: { total: 0 } }), { headers: { 'Content-Type': 'application/json' } });
  });
});
afterEach(() => { globalThis.fetch = originalFetch; setRuntimePermissions([]); });

describe('outbound import leave and recovery', () => {
  it('warns before closing, retains the pending batch and resumes it without a new upload', async () => {
    render(<OutboundDashboardPage />);
    fireEvent.click(screen.getByRole('button', { name: '导入出库数据' }));
    fireEvent.click(await screen.findByRole('button', { name: '生成待确认检查结果' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '导入出库数据' })).getByRole('button', { name: '关闭' }));
    expect(await screen.findByRole('dialog', { name: '出库数据尚未导入' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '继续确认' }));
    expect(screen.getByRole('dialog', { name: '导入出库数据' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog', { name: '导入出库数据' })).getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('button', { name: '保留并关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入出库数据' })).not.toBeInTheDocument());
    expect(new URLSearchParams(window.location.search).get('pendingImportBatchId')).toBe('OBI-RECOVER');
    fireEvent.click(screen.getByRole('button', { name: '查看并继续' }));
    const currentBatch = await screen.findByRole('region', { name: '当前保留批次' });
    expect(within(currentBatch).getByText('批次：OBI-RECOVER')).toBeInTheDocument();
    expect(within(currentBatch).getByText('状态、行数和创建时间将在恢复批次后显示。')).toBeInTheDocument();
    expect(within(currentBatch).queryByText(/状态：待确认/)).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '继续导入' }));
    await waitFor(() => expect(history.restored).toContain('OBI-RECOVER'));
    fireEvent.click(screen.getByRole('button', { name: '测试确认成功' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入出库数据' })).not.toBeInTheDocument());
    expect(new URLSearchParams(window.location.search).get('pendingImportBatchId')).toBeNull();
    expect(screen.queryByRole('button', { name: '继续导入' })).not.toBeInTheDocument();
  });

  it('recovers the saved batch entry after refresh and warns while leaving an unfinished import', async () => {
    window.history.replaceState({}, '', '/sales/volume?pendingImportBatchId=OBI-REFRESH');
    render(<OutboundDashboardPage />);
    fireEvent.click(await screen.findByRole('button', { name: '查看并继续' }));
    fireEvent.click(await screen.findByRole('button', { name: '继续导入' }));
    await waitFor(() => expect(history.restored).toContain('OBI-REFRESH'));
    const event = new Event('beforeunload', { cancelable: true });
    act(() => { window.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(new URLSearchParams(window.location.search).get('batchId')).toBe('OBI-REFRESH');
  });

  it('cannot dismiss a running check before it has a recoverable batch', async () => {
    render(<OutboundDashboardPage />);
    fireEvent.click(screen.getByRole('button', { name: '导入出库数据' }));
    fireEvent.click(await screen.findByRole('button', { name: '开始检查' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '导入出库数据' })).getByRole('button', { name: '关闭' }));
    expect(screen.getByRole('dialog', { name: '导入出库数据' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '出库数据尚未导入' })).not.toBeInTheDocument();
  });

  it('finds server-retained batches from an ordinary URL, paginates them, resumes the selected batch, and refreshes after confirmation', async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => pendingBatch(`OBI-SERVER-${index + 1}`, `第 ${index + 1} 批.xlsx`, '润佳仓'));
    const lastBatch = pendingBatch('OBI-SERVER-21', '最后一批.xlsx', '常州仓', '2026-09-05', '2026-09-06');
    let pendingBatches = [...firstPage, lastBatch];
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/outbound-import/pending')) {
        const page = Number(url.searchParams.get('page') ?? '1');
        const batches = pendingBatches.slice((page - 1) * 20, page * 20);
        return new Response(JSON.stringify({ data: { batches, total: pendingBatches.length } }), { headers: { 'Content-Type': 'application/json' } });
      }
      const data = url.pathname.endsWith('/outbound-dashboard/filters') ? { warehouses: [], shops: [], products: [], salesUnits: [] }
        : url.pathname.endsWith('/outbound-dashboard/summary') ? { totalQuantity: 0, goodsCount: 0, shopsCount: 0, warehousesCount: 0 }
          : [];
      return new Response(JSON.stringify({ data, meta: { total: 0 } }), { headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<OutboundDashboardPage />);
    expect(await screen.findByText('有 21 条待处理出库导入')).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get('pendingImportBatchId')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '查看并继续' }));
    expect(await screen.findByText('第 1 批.xlsx')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(await screen.findByText('最后一批.xlsx')).toBeInTheDocument();
    expect(screen.getByText('常州仓')).toBeInTheDocument();
    expect(screen.getByText('日期：2026-09-05 至 2026-09-06')).toBeInTheDocument();
    expect(screen.getByText('状态：待确认 · 12 行')).toBeInTheDocument();
    expect(screen.getByText('2026-09-06 16:00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '继续导入' }));
    await waitFor(() => expect(history.restored).toContain('OBI-SERVER-21'));
    expect(new URLSearchParams(window.location.search).get('batchId')).toBe('OBI-SERVER-21');

    pendingBatches = firstPage;
    fireEvent.click(screen.getByRole('button', { name: '测试确认成功' }));
    expect(await screen.findByText('有 20 条待处理出库导入')).toBeInTheDocument();
    expect(screen.queryByText('最后一批.xlsx')).not.toBeInTheDocument();
  });

  it('keeps a URL-restored batch outside the current server page and returns to the last available page after refresh', async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => pendingBatch(`OBI-SERVER-${index + 1}`, `第 ${index + 1} 批.xlsx`, '润佳仓'));
    const lastBatch = pendingBatch('OBI-SERVER-21', '最后一批.xlsx', '常州仓');
    let pendingBatches = [...firstPage, lastBatch];
    const requestedPages: number[] = [];
    window.history.replaceState({}, '', '/sales/volume?pendingImportBatchId=OBI-SERVER-21');
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/outbound-import/pending')) {
        const page = Number(url.searchParams.get('page') ?? '1');
        requestedPages.push(page);
        return new Response(JSON.stringify({ data: { batches: pendingBatches.slice((page - 1) * 20, page * 20), total: pendingBatches.length } }), { headers: { 'Content-Type': 'application/json' } });
      }
      const data = url.pathname.endsWith('/outbound-dashboard/filters') ? { warehouses: [], shops: [], products: [], salesUnits: [] }
        : url.pathname.endsWith('/outbound-dashboard/summary') ? { totalQuantity: 0, goodsCount: 0, shopsCount: 0, warehousesCount: 0 }
          : [];
      return new Response(JSON.stringify({ data, meta: { total: 0 } }), { headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<OutboundDashboardPage />);
    expect(await screen.findByText('有 21 条待处理出库导入')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看并继续' }));
    const localBatch = await screen.findByRole('region', { name: '当前保留批次' });
    const serverBatches = screen.getByRole('region', { name: '服务器待处理批次' });
    expect(within(localBatch).getByText('批次：OBI-SERVER-21')).toBeInTheDocument();
    expect(within(serverBatches).getAllByRole('button', { name: '继续导入' })).toHaveLength(20);
    expect(within(serverBatches).queryByText('最后一批.xlsx')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(await screen.findByText('最后一批.xlsx')).toBeInTheDocument();
    pendingBatches = firstPage;
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    await waitFor(() => expect(requestedPages.at(-1)).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '查看并继续' }));
    expect(await screen.findByText('第 1 批.xlsx')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '下一页' })).not.toBeInTheDocument();
  });

  it('does not show the previous server page after a page request fails and retries the requested page', async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => pendingBatch(`OBI-SERVER-${index + 1}`, `第 ${index + 1} 批.xlsx`, '润佳仓'));
    const lastBatch = pendingBatch('OBI-SERVER-21', '最后一批.xlsx', '常州仓');
    let failSecondPage = true;
    let secondPageRequests = 0;
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/outbound-import/pending')) {
        const page = Number(url.searchParams.get('page') ?? '1');
        if (page === 2) {
          secondPageRequests += 1;
          if (failSecondPage) return new Response(JSON.stringify({ code: 'INTERNAL_ERROR', message: '暂不可用' }), { headers: { 'Content-Type': 'application/json' }, status: 500 });
        }
        const batches = page === 1 ? firstPage : [lastBatch];
        return new Response(JSON.stringify({ data: { batches, total: 21 } }), { headers: { 'Content-Type': 'application/json' } });
      }
      const data = url.pathname.endsWith('/outbound-dashboard/filters') ? { warehouses: [], shops: [], products: [], salesUnits: [] }
        : url.pathname.endsWith('/outbound-dashboard/summary') ? { totalQuantity: 0, goodsCount: 0, shopsCount: 0, warehousesCount: 0 }
          : [];
      return new Response(JSON.stringify({ data, meta: { total: 0 } }), { headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<OutboundDashboardPage />);
    await screen.findByText('有 21 条待处理出库导入');
    fireEvent.click(screen.getByRole('button', { name: '查看并继续' }));
    expect(await screen.findByText('第 1 批.xlsx')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(await screen.findByText('本页待处理批次加载失败，请重试。')).toBeInTheDocument();
    const serverBatches = screen.getByRole('region', { name: '服务器待处理批次' });
    expect(within(serverBatches).queryByText('第 1 批.xlsx')).not.toBeInTheDocument();
    failSecondPage = false;
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('最后一批.xlsx')).toBeInTheDocument();
    expect(secondPageRequests).toBe(2);
  });

  it('does not load or display server recovery batches for a read-only user', async () => {
    setRuntimePermissions(['inventory.view']);
    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    render(<OutboundDashboardPage />);
    await screen.findByRole('region', { name: '销售数据工作区' });
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/outbound-import/pending'))).toBe(false);
    expect(screen.queryByText(/待处理出库导入/)).not.toBeInTheDocument();
  });

  it('keeps an unknown server-recovery state visible when loading the list fails and allows retry', async () => {
    let pendingRequestCount = 0;
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes('/outbound-import/pending')) {
        pendingRequestCount += 1;
        return new Response(JSON.stringify({ code: 'INTERNAL_ERROR', message: '暂不可用' }), { headers: { 'Content-Type': 'application/json' }, status: 500 });
      }
      const data = url.includes('/outbound-dashboard/filters') ? { warehouses: [], shops: [], products: [], salesUnits: [] }
        : url.includes('/outbound-dashboard/summary') ? { totalQuantity: 0, goodsCount: 0, shopsCount: 0, warehousesCount: 0 }
          : [];
      return new Response(JSON.stringify({ data, meta: { total: 0 } }), { headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<OutboundDashboardPage />);
    expect(await screen.findByText('待处理导入清单暂不可用')).toBeInTheDocument();
    expect(screen.getByText(/当前无法确认服务器是否仍有其他待处理批次/)).toBeInTheDocument();
    expect(screen.queryByText('有 0 条待处理出库导入')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(pendingRequestCount).toBe(2));
  });

  it('restores a saved source file without downloading it and only exposes original download when the server permits it', async () => {
    const sourceFile = {
      sourceFileId: 'OSF-HISTORY-01',
      sourceFilename: '九月出库.xlsx',
      warehouseId: null,
      createdAt: '2026-09-07T00:00:00.000Z',
      uploadedBy: '测试导入员',
      byteSize: 2048,
      sha256: 'archive-sha',
      batchId: null,
      batchStatus: null,
      latestAttempt: { stage: 'inspect', status: 'failed', errorCode: 'INVALID_WORKBOOK' },
      contentAvailable: true,
      canDownload: false
    };
    const fetchMock = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/outbound-import/source-files')) {
        return new Response(JSON.stringify({ data: { files: [sourceFile], total: 1 } }), { headers: { 'Content-Type': 'application/json' } });
      }
      const data = url.pathname.endsWith('/outbound-import/pending') ? { batches: [], total: 0 }
        : url.pathname.endsWith('/outbound-dashboard/filters') ? { warehouses: [], shops: [], products: [], salesUnits: [] }
          : url.pathname.endsWith('/outbound-dashboard/summary') ? { totalQuantity: 0, goodsCount: 0, shopsCount: 0, warehousesCount: 0 }
            : [];
      return new Response(JSON.stringify({ data, meta: { total: 0 } }), { headers: { 'Content-Type': 'application/json' } });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    render(<OutboundDashboardPage />);
    fireEvent.click(await screen.findByRole('button', { name: '导入文件' }));
    expect(await screen.findByText('九月出库.xlsx')).toBeInTheDocument();
    expect(screen.getByText('状态：已保存 · 最近读取失败')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '下载原件' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
    await waitFor(() => expect(history.restoredSourceFiles).toContain('OSF-HISTORY-01'));
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/download'))).toBe(false);
  });

  it('keeps the business lifecycle primary and appends the most recent operation result', async () => {
    const sourceFiles = [
      { sourceFileId: 'OSF-PROCESSING', sourceFilename: '检查中.xlsx', warehouseId: 'WH-RJ', createdAt: '2026-09-07T00:00:00.000Z', uploadedBy: '测试导入员', byteSize: 1024, sha256: 'processing', batchStatus: 'processing', contentAvailable: true, canDownload: false },
      { sourceFileId: 'OSF-CONFIRM-FAILED', sourceFilename: '确认失败.xlsx', warehouseId: 'WH-RJ', createdAt: '2026-09-07T00:00:00.000Z', uploadedBy: '测试导入员', byteSize: 1024, sha256: 'confirm-failed', batchStatus: 'confirmed', latestAttempt: { stage: 'confirm', status: 'failed' }, contentAvailable: true, canDownload: false },
      { sourceFileId: 'OSF-INSPECT-FAILED', sourceFilename: '读取失败.xlsx', warehouseId: 'WH-RJ', createdAt: '2026-09-07T00:00:00.000Z', uploadedBy: '测试导入员', byteSize: 1024, sha256: 'inspect-failed', batchStatus: 'confirmed', latestAttempt: { stage: 'inspect', status: 'failed' }, contentAvailable: true, canDownload: false },
      { sourceFileId: 'OSF-RECHECK-FAILED', sourceFilename: '复查失败.xlsx', warehouseId: 'WH-RJ', createdAt: '2026-09-07T00:00:00.000Z', uploadedBy: '测试导入员', byteSize: 1024, sha256: 'recheck-failed', batchStatus: 'previewed', latestAttempt: { stage: 'recheck', status: 'failed' }, contentAvailable: true, canDownload: false },
      { sourceFileId: 'OSF-CONFIRMING', sourceFilename: '确认中.xlsx', warehouseId: 'WH-RJ', createdAt: '2026-09-07T00:00:00.000Z', uploadedBy: '测试导入员', byteSize: 1024, sha256: 'confirming', batchStatus: 'confirming', contentAvailable: true, canDownload: false },
      { sourceFileId: 'OSF-RECONCILING', sourceFilename: '对账中.xlsx', warehouseId: 'WH-RJ', createdAt: '2026-09-07T00:00:00.000Z', uploadedBy: '测试导入员', byteSize: 1024, sha256: 'reconciling', batchStatus: 'reconciling', contentAvailable: true, canDownload: false }
    ];
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/outbound-import/source-files')) return new Response(JSON.stringify({ data: { files: sourceFiles, total: sourceFiles.length } }), { headers: { 'Content-Type': 'application/json' } });
      const data = url.pathname.endsWith('/outbound-import/pending') ? { batches: [], total: 0 }
        : url.pathname.endsWith('/outbound-dashboard/filters') ? { warehouses: [], shops: [], products: [], salesUnits: [] }
          : url.pathname.endsWith('/outbound-dashboard/summary') ? { totalQuantity: 0, goodsCount: 0, shopsCount: 0, warehousesCount: 0 }
            : [];
      return new Response(JSON.stringify({ data, meta: { total: 0 } }), { headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<OutboundDashboardPage />);
    fireEvent.click(await screen.findByRole('button', { name: '导入文件' }));
    expect(await screen.findByText('状态：检查中')).toBeInTheDocument();
    expect(screen.getByText('状态：已导入 · 最近确认尝试未完成')).toBeInTheDocument();
    expect(screen.getByText('状态：已导入 · 最近读取失败')).toBeInTheDocument();
    expect(screen.getByText('状态：待确认 · 最近检查失败')).toBeInTheDocument();
    expect(screen.getByText('状态：确认中')).toBeInTheDocument();
    expect(screen.getByText('状态：对账中')).toBeInTheDocument();
    expect(screen.queryByText('状态：检查失败，原件已保留')).not.toBeInTheDocument();
  });

  it('paginates source-file history without rendering the previous page as the requested page', async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => ({
      sourceFileId: `OSF-${index + 1}`,
      sourceFilename: `第 ${index + 1} 个文件.xlsx`,
      warehouseId: null,
      createdAt: '2026-09-07T00:00:00.000Z',
      uploadedBy: '测试导入员',
      byteSize: 1024,
      sha256: `sha-${index + 1}`,
      contentAvailable: true,
      canDownload: false
    }));
    const secondPage = [{ ...firstPage[0], sourceFileId: 'OSF-21', sourceFilename: '最后一个文件.xlsx' }];
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/outbound-import/source-files')) {
        const page = Number(url.searchParams.get('page') ?? '1');
        return new Response(JSON.stringify({ data: { files: page === 1 ? firstPage : secondPage, total: 21 } }), { headers: { 'Content-Type': 'application/json' } });
      }
      const data = url.pathname.endsWith('/outbound-import/pending') ? { batches: [], total: 0 }
        : url.pathname.endsWith('/outbound-dashboard/filters') ? { warehouses: [], shops: [], products: [], salesUnits: [] }
          : url.pathname.endsWith('/outbound-dashboard/summary') ? { totalQuantity: 0, goodsCount: 0, shopsCount: 0, warehousesCount: 0 }
            : [];
      return new Response(JSON.stringify({ data, meta: { total: 0 } }), { headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<OutboundDashboardPage />);
    fireEvent.click(await screen.findByRole('button', { name: '导入文件' }));
    expect(await screen.findByText('第 1 个文件.xlsx')).toBeInTheDocument();
    const historyPanel = screen.getByLabelText('导入文件历史');
    fireEvent.click(within(historyPanel).getByRole('button', { name: '下一页' }));
    expect(await screen.findByText('最后一个文件.xlsx')).toBeInTheDocument();
    expect(within(historyPanel).queryByText('第 1 个文件.xlsx')).not.toBeInTheDocument();
  });

  it('separates the latest original from confirmed monthly data and labels exports as merged confirmed data', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/outbound-import/source-files')) {
        return new Response(JSON.stringify({ data: { files: [{
          sourceFileId: 'OSF-LATEST', sourceFilename: '最新原件.xlsx', warehouseId: 'WH-RJ', createdAt: '2026-09-07T00:00:00.000Z', uploadedBy: '测试导入员', byteSize: 1024, sha256: 'latest', contentAvailable: true, canDownload: false
        }], total: 1 } }), { headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/outbound-import/monthly-data')) {
        return new Response(JSON.stringify({ data: { months: [{
          warehouseId: 'WH-RJ', warehouseName: '安徽滁州润佳仓', month: '2026-09', rowCount: 18, totalQuantity: 36, lastConfirmedAt: '2026-09-07T08:00:00.000Z', canExport: true
        }], total: 1 } }), { headers: { 'Content-Type': 'application/json' } });
      }
      const data = url.pathname.endsWith('/outbound-import/pending') ? { batches: [], total: 0 }
        : url.pathname.endsWith('/outbound-dashboard/filters') ? { warehouses: [], shops: [], products: [], salesUnits: [] }
          : url.pathname.endsWith('/outbound-dashboard/summary') ? { totalQuantity: 0, goodsCount: 0, shopsCount: 0, warehousesCount: 0 }
            : [];
      return new Response(JSON.stringify({ data, meta: { total: 0 } }), { headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<OutboundDashboardPage />);
    fireEvent.click(await screen.findByRole('button', { name: '导入文件' }));
    expect(await screen.findByRole('region', { name: '最新原件' })).toHaveTextContent('最新原件.xlsx');
    fireEvent.click(screen.getByRole('tab', { name: '已确认月度数据' }));
    const months = await screen.findByRole('region', { name: '已确认月度数据' });
    expect(months).toHaveTextContent('安徽滁州润佳仓 · 2026-09');
    expect(months).toHaveTextContent('18 行 · 36 件');
    expect(months).toHaveTextContent('仅包含已确认入库的合并数据；导出不等同于原始 Excel，也不代表完整月份。');
    expect(within(months).getByRole('button', { name: '导出合并数据' })).toBeInTheDocument();
  });
});
