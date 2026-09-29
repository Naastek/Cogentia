import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { setRuntimePermissions, setRuntimeUser } from '../../lib/permission';
import type { RouteDefinition } from '../../app/routes';
import { AssessmentCenterPage } from './AssessmentCenterPage';
import { isPastShanghaiDate } from './confirmationPresentation';

const originalFetch = globalThis.fetch;
const route: RouteDefinition = {
  id: 'assessment-documents', path: '/assessment/documents', title: '月度考核文档', centerId: 'assessment', pageId: 'documents', type: 'workflow', permission: 'assessment.view', releaseStatus: 'released'
};

const documentRow = {
  id: 'DOC-1', employeeId: 'rec-employee-1', employeeName: '黄诗敏', month: '2026-10', department: '市场部', position: '市场运营', status: 'draft' as const,
  score: null, qualified: null, updatedAt: '2026-10-01T09:00:00.000Z', archiveVersion: null, canExport: false
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), { status, headers: { 'content-type': 'application/json' } });
}

function documentDetail() {
  return {
    ...documentRow,
    employeeNo: 'GH00029',
    hireDate: null,
    previewHtml: '<main>三页文档</main>',
    sourceUpdatedAt: '2026-10-01T09:00:00.000Z',
    confirmation: { status: 'confirmed', deadline: '2026-10-15', version: 'current-v1', confirmedAt: '2026-10-02T09:00:00.000Z', confirmedVersion: 'confirmed-v1', canConfirm: false, canExportConfirmed: true }
  };
}

function installFetch(documents: unknown[] | (() => Response), detail: unknown = documentDetail()) {
  globalThis.fetch = vi.fn(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/assessment/documents')) {
      return typeof documents === 'function' ? documents() : jsonResponse(documents);
    }
    const documentId = path.match(/\/assessment\/documents\/([^/]+)$/)?.[1];
    if (documentId) {
      if (documentId === 'DOC-1') return jsonResponse(detail);
      const row = Array.isArray(documents) ? documents.find((item) => item && typeof item === 'object' && 'id' in item && item.id === documentId) : null;
      return jsonResponse({ ...documentDetail(), ...(row ?? {}) });
    }
    return jsonResponse([]);
  }) as typeof fetch;
}

describe('AssessmentCenterPage', () => {
  beforeEach(() => {
    clearApiGetCache();
    configureApiClient({ baseUrl: 'http://assessment.test/api' });
    setRuntimePermissions(['assessment.view']);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    setRuntimeUser(undefined);
    clearApiGetCache();
  });

  it('compares an immediate deadline with the Shanghai calendar day', () => {
    const crossTimezoneMoment = new Date('2026-10-01T16:30:00.000Z');
    expect(isPastShanghaiDate('2026-10-01', crossTimezoneMoment)).toBe(true);
    expect(isPastShanghaiDate('2026-10-02', crossTimezoneMoment)).toBe(false);
  });

  it('shows the real empty state when the backend returns no accessible documents', async () => {
    installFetch([]);
    render(<AssessmentCenterPage route={route} />);
    expect(await screen.findByText('尚无可查看的考核文档')).toBeInTheDocument();
    expect(screen.getByText(/请联系管理员或 HR 确认考核表已同步/)).toBeInTheDocument();
  });

  it('lets the user retry a failed document read', async () => {
    let calls = 0;
    installFetch(() => {
      calls += 1;
      return calls === 1
        ? new Response(JSON.stringify({ error: { code: 'TEMPORARY', message: '来源暂不可读' } }), { status: 503, headers: { 'content-type': 'application/json' } })
        : jsonResponse([]);
    });
    render(<AssessmentCenterPage route={route} />);
    expect(await screen.findByText('考核文档加载失败')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('尚无可查看的考核文档')).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it('does not expose an employee selector when the backend has already scoped the employee documents', async () => {
    installFetch([documentRow]);
    render(<AssessmentCenterPage route={route} />);
    expect(await screen.findByText(/黄诗敏/)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '选择员工' })).not.toBeInTheDocument();
    expect(document.querySelector('.assessment-center__document-list')).not.toBeInTheDocument();
  });

  it('lets a regular user select a prior record and displays an empty total as zero points', async () => {
    const historicalDocument = { ...documentRow, id: 'DOC-2', month: '2026-09', updatedAt: '2026-09-01T09:00:00.000Z' };
    installFetch([documentRow, historicalDocument]);
    render(<AssessmentCenterPage route={route} />);

    const recordSelect = await screen.findByRole('combobox', { name: '选择考核月份' });
    expect(recordSelect).toHaveTextContent('2026-10');
    fireEvent.click(recordSelect);
    fireEvent.click(screen.getByRole('option', { name: '2026-09' }));

    expect(await screen.findByTitle('黄诗敏 · 2026-09 月度绩效考核表')).toBeInTheDocument();
    expect(screen.getByText('总分').parentElement).toHaveTextContent('0 分');
  });

  it('keeps all employee records selectable for a full-access user', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.viewAll']);
    const anotherEmployee = { ...documentRow, id: 'DOC-2', employeeId: 'rec-employee-2', employeeName: '蔡燕', month: '2026-09', department: '人事部', position: '人事专员' };
    installFetch([documentRow, anotherEmployee]);
    render(<AssessmentCenterPage route={route} />);

    const employeeSelect = await screen.findByRole('combobox', { name: '选择员工' });
    fireEvent.click(employeeSelect);
    fireEvent.click(screen.getByRole('option', { name: '蔡燕 · 人事部 · 人事专员' }));

    expect(await screen.findByTitle('蔡燕 · 2026-09 月度绩效考核表')).toBeInTheDocument();
  });

  it('lets managers filter direct and indirect reports without dropping a person bound to both self and a report', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.viewAllReports']);
    const direct = { ...documentRow, id: 'DIRECT', employeeId: 'direct', employeeName: '直属成员', reportDepth: 0, scopes: ['self', 'direct', 'reports'] };
    const indirect = { ...documentRow, id: 'INDIRECT', employeeId: 'indirect', employeeName: '间接成员', reportDepth: 2, scopes: ['reports'], reportPath: ['直属成员', '间接成员'] };
    installFetch([direct, indirect]);
    render(<AssessmentCenterPage route={route} />);
    const scope = await screen.findByRole('combobox', { name: '查看范围' });
    fireEvent.click(scope);
    fireEvent.click(screen.getByRole('option', { name: '直属下属' }));
    const employee = screen.getByRole('combobox', { name: '选择员工' });
    fireEvent.click(employee);
    expect(screen.getByRole('option', { name: /直属成员/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /间接成员/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /直属成员/ }));
    fireEvent.click(scope);
    fireEvent.click(screen.getByRole('option', { name: '全部下属（含间接下属）' }));
    fireEvent.click(employee);
    fireEvent.click(screen.getByRole('option', { name: /间接成员/ }));
    expect(await screen.findByTitle('间接成员 · 2026-10 月度绩效考核表')).toBeInTheDocument();
    expect(screen.getByText('间接下属 · 第 2 级')).toBeInTheDocument();
  });

  it('keeps an incomplete document unavailable for print export even when export permission exists', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.export']);
    installFetch([documentRow]);
    render(<AssessmentCenterPage route={route} />);
    const button = await screen.findByRole('button', { name: '打印归档 / 另存 PDF' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('考核资料完善后可打印归档');
    expect(document.querySelector('iframe')).toHaveAttribute('sandbox', 'allow-scripts');
    expect(screen.queryByText(/内容较多时自动续页/)).not.toBeInTheDocument();
  });

  it('explains the disabled print action for an employee without export permission', async () => {
    installFetch([documentRow], { ...documentDetail(), status: 'ready' });
    render(<AssessmentCenterPage route={route} />);
    const button = await screen.findByRole('button', { name: '打印归档 / 另存 PDF' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('当前账号无打印归档权限');
    expect(screen.queryByText('评分完成')).not.toBeInTheDocument();
    expect(screen.queryByText('可归档')).not.toBeInTheDocument();
  });

  it('keeps the source refresh blocker visible even for a scored document', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.export']);
    const reason = '来源配置已变化，请先完成一次成功拉取。';
    installFetch([documentRow], { ...documentDetail(), status: 'ready', readinessMessage: reason });
    render(<AssessmentCenterPage route={route} />);
    const button = await screen.findByRole('button', { name: '打印归档 / 另存 PDF' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(reason);
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(screen.queryByText('待处理')).not.toBeInTheDocument();
    expect(screen.queryByText('可归档')).not.toBeInTheDocument();
  });

  it('collapses long readiness details without discarding the source reasons', async () => {
    const reason = '项目尚未评分；'.repeat(30);
    installFetch([documentRow], { ...documentDetail(), readinessMessage: reason });
    render(<AssessmentCenterPage route={route} />);
    const disclosure = await screen.findByRole('button', { name: '查看归档受阻原因' });
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
    fireEvent.click(disclosure);
    expect(screen.getByText(reason)).toBeVisible();
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  });

  it('places facts before the preview, removes repeated headings, and guides source correction', async () => {
    const reason = '月度汇总缺少人员关联或员工编号，不能正式归档';
    installFetch([documentRow], { ...documentDetail(), readinessMessage: reason, sourceUrl: 'https://example.feishu.cn/base/Demo?table=tblSummary' });
    render(<AssessmentCenterPage route={route} />);
    expect(await screen.findByText(/考核来源对应关系缺失/)).toBeVisible();
    expect(screen.queryByRole('link', { name: '前往飞书月度汇总' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '核对员工' })).not.toBeInTheDocument();
    expect(screen.queryByText('待完善')).not.toBeInTheDocument();
    expect(screen.queryByText('待处理')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '黄诗敏 · 2026-10' })).not.toBeInTheDocument();
    const facts = screen.getByLabelText('文档信息');
    expect(facts.compareDocumentPosition(screen.getByTitle('黄诗敏 · 2026-10 月度绩效考核表')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: '刷新列表' }).querySelector('.ds-button__icon')).not.toBeNull();
  });

  it('rereads the selected document after refresh even when its ID is unchanged', async () => {
    const detail = documentDetail();
    installFetch([documentRow], detail);
    render(<AssessmentCenterPage route={route} />);
    await screen.findByText('未归档');
    Object.assign(detail, { score: 95, archiveVersion: 2 });
    fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
    expect(await screen.findByText('V2')).toBeInTheDocument();
    expect(screen.getByText('总分').parentElement).toHaveTextContent('95 分');
  });

  it('reports refresh failure instead of silently presenting old data as fresh', async () => {
    let calls = 0;
    installFetch(() => ++calls === 1 ? jsonResponse([documentRow]) : new Response(JSON.stringify({ error: { code: 'TEMPORARY', message: '暂时无法读取' } }), { status: 503, headers: { 'content-type': 'application/json' } }));
    render(<AssessmentCenterPage route={route} />);
    await screen.findByText('未归档');
    fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
    expect(await screen.findByText('刷新失败，当前显示上次读取的文档')).toBeVisible();
    expect(screen.getByTitle('黄诗敏 · 2026-10 月度绩效考核表')).toBeInTheDocument();
  });

  it('updates the displayed archive version after preparing an export', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.export']);
    installFetch([documentRow], { ...documentDetail(), status: 'ready', canExport: true });
    const readFetch = globalThis.fetch;
    globalThis.fetch = vi.fn((input, init) => String(input).endsWith('/export') ? Promise.resolve(jsonResponse({ html: '<main>归档</main>', fileName: 'demo.html', version: 3 })) : readFetch(input, init));
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:assessment-export');
    URL.revokeObjectURL = vi.fn();
    try {
      render(<AssessmentCenterPage route={route} />);
      fireEvent.click(await screen.findByRole('button', { name: '打印归档 / 另存 PDF' }));
      await waitFor(() => expect(screen.getByText('归档版本').parentElement).toHaveTextContent('V3'));
      expect(screen.getByRole('link', { name: '打开打印页' })).toHaveAttribute('href', 'blob:assessment-export');
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it('ignores an earlier list request that resolves after a newer request', async () => {
    let resolveOld!: (response: Response) => void;
    let calls = 0;
    installFetch(() => ++calls === 1 ? new Response() : jsonResponse([documentRow]));
    const readFetch = globalThis.fetch;
    globalThis.fetch = vi.fn((input, init) => {
      if (String(input).endsWith('/assessment/documents') && calls++ === 0) return new Promise<Response>((resolve) => { resolveOld = resolve; });
      return readFetch(input, init);
    });
    render(<StrictMode><AssessmentCenterPage route={route} /></StrictMode>);
    await screen.findByText('未归档');
    resolveOld(jsonResponse([]));
    await waitFor(() => expect(screen.getByTitle('黄诗敏 · 2026-10 月度绩效考核表')).toBeInTheDocument());
    expect(screen.queryByText('尚无可查看的考核文档')).not.toBeInTheDocument();
  });

  it('does not attach an old export to the next selected month', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.export']);
    const prior = { ...documentRow, id: 'DOC-2', month: '2026-09' };
    installFetch([documentRow, prior], { ...documentDetail(), status: 'ready', canExport: true });
    const readFetch = globalThis.fetch;
    let resolveExport!: (response: Response) => void;
    globalThis.fetch = vi.fn((input, init) => String(input).endsWith('/export') ? new Promise<Response>((resolve) => { resolveExport = resolve; }) : readFetch(input, init));
    render(<AssessmentCenterPage route={route} />);
    fireEvent.click(await screen.findByRole('button', { name: '打印归档 / 另存 PDF' }));
    fireEvent.click(screen.getByRole('combobox', { name: '选择考核月份' }));
    fireEvent.click(screen.getByRole('option', { name: '2026-09' }));
    await screen.findByTitle('黄诗敏 · 2026-09 月度绩效考核表');
    expect(screen.getByRole('button', { name: '打印归档 / 另存 PDF' })).not.toHaveAttribute('aria-busy');
    resolveExport(jsonResponse({ html: '<main>十月归档</main>', fileName: 'october.html', version: 5 }));
    await waitFor(() => expect(screen.getByRole('button', { name: '打印归档 / 另存 PDF' })).not.toHaveAttribute('aria-busy'));
    expect(screen.queryByRole('link', { name: '打开打印页' })).not.toBeInTheDocument();
    expect(screen.getByText('归档版本').parentElement).toHaveTextContent('未归档');
  });

  it('prioritizes an employee month that still needs confirmation and labels it in the month picker', async () => {
    const pending = { ...documentRow, id: 'DOC-2', month: '2026-09', confirmation: { status: 'pending' as const, deadline: '2026-10-15', version: 'current-v2', confirmedAt: null, confirmedVersion: null, canConfirm: true, canExportConfirmed: false } };
    installFetch([documentRow, pending]);
    render(<AssessmentCenterPage route={route} />);

    expect(await screen.findByTitle('黄诗敏 · 2026-09 月度绩效考核表')).toBeInTheDocument();
    expect(screen.getByText('有 1 个月份待确认')).toBeVisible();
    fireEvent.click(screen.getByRole('combobox', { name: '选择考核月份' }));
    expect(screen.getByRole('option', { name: '2026-09 · 待确认' })).toBeInTheDocument();
  });

  it('lets only a server-authorized employee confirm the current version and refreshes the document', async () => {
    let confirmed = false;
    let confirmRequest: RequestInit | undefined;
    const pendingConfirmation = { status: 'pending' as const, deadline: '2026-10-15', version: 'current-v2', confirmedAt: null, confirmedVersion: null, canConfirm: true, canExportConfirmed: false };
    const confirmedConfirmation = { status: 'confirmed' as const, deadline: '2026-10-15', version: 'current-v2', confirmedAt: '2026-10-03T09:00:00.000Z', confirmedVersion: 'current-v2', canConfirm: false, canExportConfirmed: true };
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      const confirmation = confirmed ? confirmedConfirmation : pendingConfirmation;
      if (path.endsWith('/assessment/documents')) return jsonResponse([{ ...documentRow, status: 'ready', canExport: confirmed, confirmation }]);
      if (path.endsWith('/assessment/documents/DOC-1')) return jsonResponse({ ...documentDetail(), status: 'ready', canExport: confirmed, confirmation });
      if (path.endsWith('/assessment/documents/DOC-1/confirm')) {
        confirmRequest = init;
        confirmed = true;
        return jsonResponse({ ...documentDetail(), status: 'ready', canExport: true, confirmation: confirmedConfirmation });
      }
      return jsonResponse([]);
    }) as typeof fetch;
    render(<AssessmentCenterPage route={route} />);

    fireEvent.click(await screen.findByRole('button', { name: '确认 2026-10 考核' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('黄诗敏 · 2026-10');
    expect(screen.getByRole('dialog')).toHaveTextContent('截止前内容再次变化时，需要你重新确认。');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认 2026-10 考核' }));
    await waitFor(() => expect(screen.getByText('员工已确认当前考核内容。')).toBeVisible());
    expect(confirmRequest).toEqual(expect.objectContaining({ method: 'POST', body: JSON.stringify({ expectedVersion: 'current-v2' }) }));
    expect(screen.getByRole('button', { name: '确认 2026-10 考核' })).toBeDisabled();
  });

  it('keeps a changed current version from printing until the user explicitly selects the confirmed version', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.export']);
    const confirmation = { status: 'changed' as const, deadline: '2026-10-15', version: 'current-v3', confirmedAt: '2026-10-02T09:00:00.000Z', confirmedVersion: 'confirmed-v2', canConfirm: true, canExportConfirmed: true };
    installFetch([{ ...documentRow, status: 'ready', confirmation }], { ...documentDetail(), status: 'ready', confirmation, confirmedPreviewHtml: '<main>已确认版本</main>' });
    const readFetch = globalThis.fetch;
    globalThis.fetch = vi.fn((input, init) => String(input).endsWith('/export')
      ? Promise.resolve(jsonResponse({ html: '<main>打印</main>', fileName: 'confirmed.html', version: 4 }))
      : readFetch(input, init));
    const originalCreate = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:confirmed-export');
    try {
      render(<AssessmentCenterPage route={route} />);
      const print = await screen.findByRole('button', { name: '打印归档 / 另存 PDF' });
      expect(print).toBeDisabled();
      expect(print).toHaveAccessibleDescription('当前内容与上次已确认版本不同，请重新确认后再打印新版');
      fireEvent.click(screen.getByRole('button', { name: '已确认版本' }));
      expect(document.querySelector('iframe')).toHaveAttribute('srcdoc', '<main>已确认版本</main>');
      fireEvent.click(screen.getByRole('button', { name: '打印归档 / 另存 PDF' }));
      await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://assessment.test/api/assessment/documents/DOC-1/export', expect.objectContaining({ body: JSON.stringify({ confirmedVersion: 'confirmed-v2' }) })));
    } finally {
      URL.createObjectURL = originalCreate;
    }
  });

  it('shows deadline management only to the dedicated confirmation manager permission', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.confirmation.manage']);
    globalThis.fetch = vi.fn(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/assessment/documents')) return jsonResponse([documentRow]);
      if (path.endsWith('/assessment/documents/DOC-1')) return jsonResponse(documentDetail());
      if (path.endsWith('/assessment/monthly-deadlines/2026-10')) return jsonResponse({ month: '2026-10', deadline: null, status: 'unconfigured' });
      return jsonResponse([]);
    }) as typeof fetch;
    render(<AssessmentCenterPage route={route} />);

    expect(await screen.findByText('2026-10 考核确认截止日期')).toBeVisible();
    expect(screen.getByText('适用于 2026-10 全体员工，可跨月截止。')).toBeVisible();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://assessment.test/api/assessment/monthly-deadlines/2026-10', expect.anything()));
  });

  it.each([
    ['unconfigured', ['self'], '请先由人事设置该考核月份的确认截止日期。'],
    ['expired', ['self'], '该考核月份已截止，不能再确认。'],
    ['confirmed', ['self'], '该月份考核已确认，无需重复确认。'],
    ['pending', ['reports'], '需员工本人登录并选择该考核月份确认，人事或主管不能代确认。']
  ])('keeps the %s confirmation entry visible with a reason and prevents submission', async (status, scopes, reason) => {
    const detail = documentDetail();
    installFetch([documentRow], { ...detail, scopes, confirmation: { ...detail.confirmation, status, canConfirm: false } });
    render(<AssessmentCenterPage route={route} />);
    const button = await screen.findByRole('button', { name: '确认 2026-10 考核' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(reason);
    expect(screen.getByText(reason)).toBeVisible();
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(vi.mocked(globalThis.fetch).mock.calls.some(([url]) => String(url).endsWith('/confirm'))).toBe(false);
  });

  it('updates the confirmation entry, deadline label and request together when selecting a historical month', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.confirmation.manage']);
    const prior = { ...documentRow, id: 'DOC-2', month: '2026-08' };
    installFetch([documentRow, prior]);
    const readFetch = globalThis.fetch;
    globalThis.fetch = vi.fn((input, init) => String(input).includes('/monthly-deadlines/')
      ? Promise.resolve(jsonResponse({ month: String(input).split('/').at(-1), deadline: null, status: 'unconfigured' }))
      : readFetch(input, init));
    render(<AssessmentCenterPage route={route} />);
    expect(await screen.findByText('员工确认 · 2026-10')).toBeVisible();
    fireEvent.click(screen.getByRole('combobox', { name: '选择考核月份' }));
    fireEvent.click(screen.getByRole('option', { name: '2026-08' }));
    expect(await screen.findByText('员工确认 · 2026-08')).toBeVisible();
    expect(screen.getByRole('button', { name: '确认 2026-08 考核' })).toBeDisabled();
    expect(screen.getByText('2026-08 考核确认截止日期')).toBeVisible();
    expect(screen.queryByText('2026-10 考核确认截止日期')).not.toBeInTheDocument();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://assessment.test/api/assessment/monthly-deadlines/2026-08', expect.anything()));
  });

  it('lets an assessment manager sync and inspect the same source people table', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.manage']);
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/assessment/documents')) return jsonResponse([documentRow]);
      if (path.endsWith('/assessment/documents/DOC-1')) return jsonResponse(documentDetail());
      if (path.endsWith('/assessment/source-status')) return jsonResponse({ configured: true, enabled: true, writesEnabled: true, lastSyncedAt: null, lastSyncStatus: 'idle', lastSyncMessage: null, sourceUrl: 'https://example.feishu.cn/wiki/assessment', peopleTableId: 'tblPeople', syncIntervalMinutes: 1440, mappingMode: 'people-table', sources: [{ id: 'rec-1', personRecordId: 'rec-1', name: '祝慧婷', employeeNo: null, department: '人事部', position: null, detailTableId: 'tblDetail', detailTableName: '祝慧婷绩效明细', detailUrl: null, status: 'ready', message: null, documentCount: 1 }] });
      if (path.endsWith('/assessment/sync') && init?.method === 'POST') return jsonResponse({ syncedAt: '2026-10-01T00:00:00.000Z', employeeCount: 1, documentCount: 1, warnings: [] });
      return jsonResponse([]);
    }) as typeof fetch;
    render(<AssessmentCenterPage route={route} />);
    fireEvent.click(await screen.findByRole('button', { name: '来源人员' }));
    expect(await screen.findByText('祝慧婷')).toBeVisible();
    fireEvent.click(screen.getAllByRole('button', { name: '关闭' }).at(-1)!);
    fireEvent.click(screen.getByRole('button', { name: '同步飞书' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://assessment.test/api/assessment/sync', expect.objectContaining({ method: 'POST' })));
  });
});
