import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { OutboundDashboardPage } from './OutboundDashboardPage';

const history = vi.hoisted(() => ({ restored: [] as string[] }));
vi.mock('./OutboundImportPage', () => ({
  OutboundImportWorkspace: ({ restoreBatchId, onStateChange, onConfirmed }: {
    restoreBatchId: string;
    onStateChange?: (state: { batchId: string | null; sourceFilename: string; pending: boolean; busy: boolean }) => void;
    onConfirmed: (preview: { batchId: string; period: { start: string; end: string } }) => void;
  }) => {
    useEffect(() => {
      history.restored.push(restoreBatchId);
      if (restoreBatchId) onStateChange?.({ batchId: restoreBatchId, sourceFilename: '本地验收-待确认.xlsx', pending: true, busy: false });
    }, [restoreBatchId, onStateChange]);
    return <>
      <button onClick={() => onStateChange?.({ batchId: 'OBI-RECOVER', sourceFilename: '本地验收-待确认.xlsx', pending: true, busy: false })}>生成待确认检查结果</button>
      <button onClick={() => onStateChange?.({ batchId: null, sourceFilename: '本地验收-处理中.xlsx', pending: true, busy: true })}>开始检查</button>
      <button onClick={() => onConfirmed({ batchId: 'OBI-RECOVER', period: { start: '2026-09-01', end: '2026-09-06' } })}>测试确认成功</button>
    </>;
  }
}));
const originalFetch = globalThis.fetch;
beforeEach(() => {
  window.history.replaceState({}, '', '/sales/volume');
  configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  setRuntimePermissions(['inventory.manage', 'inventory.view']);
  history.restored = [];
  globalThis.fetch = vi.fn(async (input) => {
    const url = String(input);
    const data = url.includes('/outbound-dashboard/filters') ? { warehouses: [], shops: [], products: [], salesUnits: [] }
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
    fireEvent.click(screen.getByRole('button', { name: '继续导入' }));
    await waitFor(() => expect(history.restored).toContain('OBI-RECOVER'));
    fireEvent.click(screen.getByRole('button', { name: '测试确认成功' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入出库数据' })).not.toBeInTheDocument());
    expect(new URLSearchParams(window.location.search).get('pendingImportBatchId')).toBeNull();
    expect(screen.queryByRole('button', { name: '继续导入' })).not.toBeInTheDocument();
  });

  it('recovers the saved batch entry after refresh and warns while leaving an unfinished import', async () => {
    window.history.replaceState({}, '', '/sales/volume?pendingImportBatchId=OBI-REFRESH');
    render(<OutboundDashboardPage />);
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
});
