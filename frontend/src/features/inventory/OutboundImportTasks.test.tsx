import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import type { OutboundImportTaskCounts, PendingOutboundImportBatch } from '../../api/services/outbound';
import { OutboundImportTasks } from './OutboundImportTasks';

const originalFetch = globalThis.fetch;
const emptyCounts: OutboundImportTaskCounts = { actionable: 0, history: 0, running: 0, ready: 0, needsAttention: 0, completedElsewhere: 0, historicalReview: 0 };
function batch(taskState: PendingOutboundImportBatch['taskState'], id = taskState): PendingOutboundImportBatch {
  return { batchId: `OBI-${id}`, status: taskState === 'running' ? 'reconciling' : 'previewed', warehouseId: 'WH-LOCAL', warehouseName: '本地验收仓', sourceFilename: `本地验收-${id}.xlsx`, periodStart: '2026-09-01', periodEnd: '2026-09-06', rowCount: 2325, createdAt: '2026-09-07T03:47:53Z', taskState, reason: `${id} 的处理说明`, relatedBatchId: taskState === 'completed_elsewhere' || taskState === 'historical_review' ? 'OBI-CONFIRMED' : null };
}
function response(rows: PendingOutboundImportBatch[], counts: OutboundImportTaskCounts, total = rows.length) {
  return new Response(JSON.stringify({ data: { batches: rows, total, counts } }), { headers: { 'Content-Type': 'application/json' } });
}
beforeEach(() => { configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' }); });
afterEach(() => { globalThis.fetch = originalFetch; });

describe('outbound import task classification UI', () => {
  it('keeps historical previews out of the current-task count and opens the completed batch without confirming anything', async () => {
    const counts = { ...emptyCounts, history: 74, completedElsewhere: 1, historicalReview: 73 };
    const completed = batch('completed_elsewhere');
    const resume = vi.fn();
    const fetch = vi.fn(async (input: unknown) => response(new URL(String(input)).searchParams.get('view') === 'history' ? [completed] : [], counts));
    globalThis.fetch = fetch as typeof globalThis.fetch;
    render(<OutboundImportTasks localBatch={null} onResume={resume} reloadToken={0} />);
    expect(await screen.findByText('历史导入记录')).toBeInTheDocument();
    expect(screen.queryByText(/74.*当前导入记录/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看导入记录' }));
    expect(screen.queryByRole('button', { name: '仓库与文件筛选' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByText(completed.sourceFilename));
    fireEvent.click(screen.getByRole('button', { name: '查看完成记录' }));
    expect(resume).toHaveBeenCalledWith('OBI-CONFIRMED', completed.sourceFilename);
    expect(fetch.mock.calls.every(([input]) => String(input).includes('/outbound-import/pending?'))).toBe(true);
  });

  it('retains a distinct historical-review label and exposes both old and later batches for comparison', async () => {
    const counts = { ...emptyCounts, history: 1, historicalReview: 1 };
    const historical = batch('historical_review');
    const resume = vi.fn();
    globalThis.fetch = vi.fn(async (input) => response(new URL(String(input)).searchParams.get('view') === 'history' ? [historical] : [], counts));
    render(<OutboundImportTasks localBatch={null} onResume={resume} reloadToken={0} />);
    fireEvent.click(await screen.findByRole('button', { name: '查看导入记录' }));
    const row = (await screen.findByText(historical.sourceFilename)).closest('tr')!;
    expect(within(row).getByText('历史待核实')).toBeInTheDocument();
    expect(within(row).queryByText('已有完成记录')).not.toBeInTheDocument();
    fireEvent.click(row);
    expect(screen.getByRole('button', { name: '核对旧预览' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看后续导入' }));
    expect(resume).toHaveBeenCalledWith('OBI-CONFIRMED', historical.sourceFilename);
  });

  it.each([
    ['ready', '检查并确认', '待确认'],
    ['needs_attention', '处理问题', '需修正'],
    ['running', '查看进度', '对账中']
  ] as const)('uses the appropriate action for %s and supports keyboard row activation', async (taskState, action, label) => {
    const current = batch(taskState);
    const counts = { ...emptyCounts, actionable: 1, ready: taskState === 'ready' ? 1 : 0, needsAttention: taskState === 'needs_attention' ? 1 : 0, running: taskState === 'running' ? 1 : 0 };
    const resume = vi.fn();
    globalThis.fetch = vi.fn(async () => response([current], counts));
    render(<OutboundImportTasks localBatch={null} onResume={resume} reloadToken={0} />);
    fireEvent.click(await screen.findByRole('button', { name: '查看导入记录' }));
    const row = screen.getByText(current.sourceFilename).closest('tr')!;
    expect(within(row).getByText(label)).toBeInTheDocument();
    row.focus();
    fireEvent.keyDown(row, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: action }));
    expect(resume).toHaveBeenCalledWith(current.batchId, current.sourceFilename);
  });

  it('does not show stale records when changing categories and ignores an obsolete response', async () => {
    const counts = { ...emptyCounts, actionable: 1, ready: 1, history: 1, historicalReview: 1 };
    let resolveHistory: (value: Response) => void = () => undefined;
    globalThis.fetch = vi.fn((input) => new URL(String(input)).searchParams.get('view') === 'history'
      ? new Promise<Response>((resolve) => { resolveHistory = resolve; })
      : Promise.resolve(response([batch('ready')], counts)));
    render(<OutboundImportTasks localBatch={null} onResume={vi.fn()} reloadToken={0} />);
    fireEvent.click(await screen.findByRole('button', { name: '查看导入记录' }));
    fireEvent.click(screen.getByRole('tab', { name: '历史预览（1）' }));
    expect(screen.queryByText('本地验收-ready.xlsx')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '待处理（1）' }));
    expect(await screen.findByText('本地验收-ready.xlsx')).toBeInTheDocument();
    await act(async () => { resolveHistory(response([batch('historical_review')], counts)); });
    expect(screen.queryByText('本地验收-historical_review.xlsx')).not.toBeInTheDocument();
  });

  it('closes with Escape and restores focus to the task entry', async () => {
    globalThis.fetch = vi.fn(async () => response([batch('ready')], { ...emptyCounts, actionable: 1, ready: 1 }));
    render(<OutboundImportTasks localBatch={null} onResume={vi.fn()} reloadToken={0} />);
    const trigger = await screen.findByRole('button', { name: '查看导入记录' });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '出库导入记录' });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '出库导入记录' })).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
