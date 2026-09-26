import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationProvider, resetNotificationsForTests } from '@ds';
import { beforeAppNavigationEvent } from '../../lib/navigation/useNavigationGuard';
import { SalesMonthlyStatsImportModal } from './SalesMonthlyStatsImportModal';

const {
  confirmSalesMonthlyStatsPreview,
  getSalesMonthlyStatsPendingPreview,
  listSalesMonthlyStatsPendingPreviews,
  listSalesMonthlyStatsSalespeople,
  previewSalesMonthlyStatsWorkbook
} = vi.hoisted(() => ({
  confirmSalesMonthlyStatsPreview: vi.fn(),
  getSalesMonthlyStatsPendingPreview: vi.fn(),
  listSalesMonthlyStatsPendingPreviews: vi.fn(),
  listSalesMonthlyStatsSalespeople: vi.fn(),
  previewSalesMonthlyStatsWorkbook: vi.fn()
}));

vi.mock('../../api/services/salesMonthlyStats', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services/salesMonthlyStats')>();
  return {
    ...actual,
    confirmSalesMonthlyStatsPreview,
    getSalesMonthlyStatsPendingPreview,
    listSalesMonthlyStatsPendingPreviews,
    listSalesMonthlyStatsSalespeople,
    previewSalesMonthlyStatsWorkbook
  };
});

vi.mock('./SalesMonthlyStatsSheets', () => ({
  SalesMonthlyStatsSheetOrder: () => <div>工作表核对结果</div>
}));

const pendingPreview = {
  id: 'SMSP-pending',
  settlementMonth: '2026-07',
  salespersonUserId: 'USER-1',
  salespersonName: '陈君权',
  sourceFilename: '7月销量.xlsx',
  createdAt: '2026-09-06T01:00:00.000Z'
};

const fullPreview = {
  ...pendingPreview,
  fingerprint: 'preview-fingerprint',
  sheets: [{ sheetName: '鹰嘴豆奶', lastRowNo: 4, quantity: '12', amount: '345.6' }],
  skippedSheets: [],
  totalQuantity: '12',
  grossAmount: '345.6',
  existingPerson: null
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, reject, resolve };
}

function renderModal(props: Partial<ComponentProps<typeof SalesMonthlyStatsImportModal>> = {}) {
  const onOpenChange = props.onOpenChange ?? vi.fn();
  const onSuccess = props.onSuccess ?? vi.fn();
  const view = render(
    <NotificationProvider>
      <SalesMonthlyStatsImportModal
        month="2026-07"
        onOpenChange={onOpenChange}
        onSuccess={onSuccess}
        open
        {...props}
      />
    </NotificationProvider>
  );
  return { ...view, onOpenChange, onSuccess };
}

async function resumePendingPreview() {
  await screen.findByRole('button', { name: '继续核对' });
  fireEvent.click(screen.getByRole('button', { name: '继续核对' }));
  await screen.findByText('工作表核对结果');
}

describe('SalesMonthlyStatsImportModal', () => {
  beforeEach(() => {
    resetNotificationsForTests();
    confirmSalesMonthlyStatsPreview.mockReset();
    getSalesMonthlyStatsPendingPreview.mockReset();
    listSalesMonthlyStatsPendingPreviews.mockReset();
    listSalesMonthlyStatsSalespeople.mockReset();
    previewSalesMonthlyStatsWorkbook.mockReset();
    listSalesMonthlyStatsSalespeople.mockResolvedValue({ data: [{ id: 'USER-1', name: '陈君权', roleId: 'sales', roleLabel: '销售' }] });
    listSalesMonthlyStatsPendingPreviews.mockResolvedValue({
      data: [pendingPreview],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1, hasMore: false, nextPage: null }
    });
    getSalesMonthlyStatsPendingPreview.mockResolvedValue({ data: fullPreview });
    confirmSalesMonthlyStatsPreview.mockResolvedValue({ data: { settlementMonth: '2026-07' } });
  });

  afterEach(() => {
    act(() => {
      resetNotificationsForTests();
    });
  });

  it('associates the file selection button with its accepted-file hint', async () => {
    renderModal();

    expect(await screen.findByRole('button', { name: '2. 销量附件 (.xlsx)' })).toHaveAccessibleDescription('支持常规包含多 Sheet 的月度销量表格（.xlsx）');
  });

  it('asks before closing a checked preview and preserves it only after explicit confirmation', async () => {
    const { onOpenChange } = renderModal();
    await resumePendingPreview();

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByRole('dialog', { name: '尚未纳入统计' })).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getByRole('dialog', { name: '尚未纳入统计' })).getByRole('button', { name: '继续核对' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '尚未纳入统计' })).not.toBeInTheDocument());
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: '保留并关闭' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('resumes a pending server preview without a file or a second preview upload, and confirms its original id once', async () => {
    renderModal();
    await resumePendingPreview();

    expect(getSalesMonthlyStatsPendingPreview).toHaveBeenCalledWith('SMSP-pending');
    expect(previewSalesMonthlyStatsWorkbook).not.toHaveBeenCalled();

    const confirmButton = screen.getByRole('button', { name: '确认纳入该销售统计' });
    fireEvent.click(confirmButton);
    fireEvent.click(confirmButton);

    await waitFor(() => expect(confirmSalesMonthlyStatsPreview).toHaveBeenCalledTimes(1));
    expect(confirmSalesMonthlyStatsPreview).toHaveBeenCalledWith('SMSP-pending');
  });

  it('cancels a cancellable application navigation when the user chooses to continue checking', async () => {
    renderModal();
    await resumePendingPreview();
    const cancel = vi.fn();
    const proceed = vi.fn();

    await act(async () => {
      window.dispatchEvent(new CustomEvent(beforeAppNavigationEvent, { detail: { cancel, canCancel: true, proceed } }));
    });
    const dialog = await screen.findByRole('dialog', { name: '尚未纳入统计' });
    fireEvent.click(within(dialog).getByRole('button', { name: '继续核对' }));

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(proceed).not.toHaveBeenCalled();
  });

  it('keeps an uncancellable navigation blocked while resuming, then proceeds after preserving the preview', async () => {
    const resume = deferred<{ data: typeof fullPreview }>();
    getSalesMonthlyStatsPendingPreview.mockReturnValueOnce(resume.promise);
    renderModal();
    await screen.findByRole('button', { name: '继续核对' });
    fireEvent.click(screen.getByRole('button', { name: '继续核对' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '继续核对' })).toBeDisabled());

    const cancel = vi.fn();
    const proceed = vi.fn();
    await act(async () => {
      window.dispatchEvent(new CustomEvent(beforeAppNavigationEvent, { detail: { cancel, canCancel: false, proceed } }));
    });
    const busyDialog = await screen.findByRole('dialog', { name: '正在读取待确认附件' });
    expect(within(busyDialog).getByRole('button', { name: '继续等待' })).toBeDisabled();
    expect(cancel).not.toHaveBeenCalled();

    await act(async () => { resume.resolve({ data: fullPreview }); });
    const confirmation = await screen.findByRole('dialog', { name: '尚未纳入统计' });
    expect(within(confirmation).getByRole('button', { name: '继续核对' })).toBeDisabled();
    fireEvent.click(within(confirmation).getByRole('button', { name: '保留并关闭' }));
    expect(proceed).toHaveBeenCalledTimes(1);
  });

  it('drops a stale pending-list response after close and month change', async () => {
    const first = deferred<{ data: typeof pendingPreview[]; meta: { page: number; pageSize: number; total: number; totalPages: number; hasMore: boolean; nextPage: null } }>();
    listSalesMonthlyStatsPendingPreviews
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0, hasMore: false, nextPage: null } });
    const { rerender } = renderModal();

    rerender(
      <NotificationProvider>
        <SalesMonthlyStatsImportModal month="2026-08" onOpenChange={vi.fn()} onSuccess={vi.fn()} open={false} />
      </NotificationProvider>
    );
    rerender(
      <NotificationProvider>
        <SalesMonthlyStatsImportModal month="2026-08" onOpenChange={vi.fn()} onSuccess={vi.fn()} open />
      </NotificationProvider>
    );
    await act(async () => { first.resolve({ data: [pendingPreview], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1, hasMore: false, nextPage: null } }); });

    await waitFor(() => expect(listSalesMonthlyStatsPendingPreviews).toHaveBeenCalledWith('2026-08', 1, 20));
    expect(screen.queryByText('7月销量.xlsx')).not.toBeInTheDocument();
  });

  it('does not restore an old resume request after close and reopening the same month', async () => {
    const resume = deferred<{ data: typeof fullPreview }>();
    getSalesMonthlyStatsPendingPreview.mockReturnValueOnce(resume.promise);
    const { rerender } = renderModal();

    await screen.findByRole('button', { name: '继续核对' });
    fireEvent.click(screen.getByRole('button', { name: '继续核对' }));

    rerender(
      <NotificationProvider>
        <SalesMonthlyStatsImportModal month="2026-07" onOpenChange={vi.fn()} onSuccess={vi.fn()} open={false} />
      </NotificationProvider>
    );
    rerender(
      <NotificationProvider>
        <SalesMonthlyStatsImportModal month="2026-07" onOpenChange={vi.fn()} onSuccess={vi.fn()} open />
      </NotificationProvider>
    );
    await act(async () => { resume.resolve({ data: fullPreview }); });

    await waitFor(() => expect(listSalesMonthlyStatsPendingPreviews).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('工作表核对结果')).not.toBeInTheDocument();
  });

  it('keeps the checked preview available for a retry when confirmation fails', async () => {
    confirmSalesMonthlyStatsPreview.mockRejectedValueOnce(new Error('temporary failure'));
    renderModal();
    await resumePendingPreview();

    fireEvent.click(screen.getByRole('button', { name: '确认纳入该销售统计' }));
    await waitFor(() => expect(confirmSalesMonthlyStatsPreview).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: '确认纳入该销售统计' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: '确认纳入该销售统计' }));
    await waitFor(() => expect(confirmSalesMonthlyStatsPreview).toHaveBeenCalledTimes(2));
  });
});
