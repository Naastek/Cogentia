import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { setRuntimePermissions, setRuntimeUser } from '../../lib/permission';
import type { RouteDefinition } from '../../app/routes';
import { AssessmentCenterPage } from './AssessmentCenterPage';

const originalFetch = globalThis.fetch;
const route: RouteDefinition = {
  id: 'assessment-documents', path: '/assessment/documents', title: '月度考核文档', centerId: 'assessment', pageId: 'documents', type: 'workflow', permission: 'assessment.view', releaseStatus: 'released'
};

const documentRow = {
  id: 'DOC-1', employeeId: 'rec-employee-1', employeeName: '黄诗敏', month: '2026-10', department: '市场部', position: '市场运营', status: 'draft' as const,
  scopes: ['self'], score: null, qualified: null, updatedAt: '2026-10-01T09:00:00.000Z', archiveVersion: null, canExport: false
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
    archive: { status: 'archived', version: 1, archivedAt: '2026-10-02T09:00:00.000Z', canArchive: false, canRefresh: false, contentVersion: 'current-v1' },
    archives: [{ version: 1, archivedAt: '2026-10-02T09:00:00.000Z', archivedBy: '员工甲' }], selectedArchiveVersion: null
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
    vi.spyOn(window, 'open').mockReturnValue(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    setRuntimeUser(undefined);
    clearApiGetCache();
    vi.restoreAllMocks();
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
    expect(await screen.findByTitle('黄诗敏：2026-10 月度绩效考核表')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '选择员工' })).not.toBeInTheDocument();
    expect(screen.queryByText('员工')).not.toBeInTheDocument();
    expect(document.querySelector('.assessment-center__document-list')).not.toBeInTheDocument();
  });

  it('lets a regular user select a prior record without a misleading total', async () => {
    const historicalDocument = { ...documentRow, id: 'DOC-2', month: '2026-09', updatedAt: '2026-09-01T09:00:00.000Z' };
    installFetch([documentRow, historicalDocument]);
    render(<AssessmentCenterPage route={route} />);

    const recordSelect = await screen.findByRole('combobox', { name: '选择考核月份' });
    expect(recordSelect).toHaveTextContent('2026-10');
    fireEvent.click(recordSelect);
    fireEvent.click(screen.getByRole('option', { name: '2026-09' }));

    expect(await screen.findByTitle('黄诗敏：2026-09 月度绩效考核表')).toBeInTheDocument();
    expect(screen.queryByText('总分')).not.toBeInTheDocument();
  });

  it('keeps all employee records selectable for a full-access user', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.viewAll']);
    const anotherEmployee = { ...documentRow, id: 'DOC-2', employeeId: 'rec-employee-2', employeeName: '蔡燕', month: '2026-09', department: '人事部', position: '人事专员' };
    installFetch([documentRow, anotherEmployee]);
    render(<AssessmentCenterPage route={route} />);

    const employeeSelect = await screen.findByRole('combobox', { name: '选择员工' });
    fireEvent.click(employeeSelect);
    fireEvent.click(screen.getByRole('option', { name: '蔡燕，人事部，人事专员' }));

    expect(await screen.findByTitle('蔡燕：2026-09 月度绩效考核表')).toBeInTheDocument();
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
    expect(await screen.findByTitle('间接成员：2026-10 月度绩效考核表')).toBeInTheDocument();
    expect(screen.getByText('间接下属（第 2 级）')).toBeInTheDocument();
  });

  it('keeps an incomplete document unavailable for print export even when export permission exists', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.export']);
    installFetch([documentRow]);
    render(<AssessmentCenterPage route={route} />);
    const button = await screen.findByRole('button', { name: '归档并打印' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('考核资料完善后可归档并打印');
    expect(document.querySelector('iframe')).toHaveAttribute('sandbox', 'allow-scripts');
    expect(screen.queryByText(/内容较多时自动续页/)).not.toBeInTheDocument();
  });

  it('keeps print disabled when the backend has not authorized the document for archival', async () => {
    installFetch([documentRow], { ...documentDetail(), status: 'ready' });
    render(<AssessmentCenterPage route={route} />);
    const button = await screen.findByRole('button', { name: '归档并打印' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('考核资料完善后可归档并打印');
    expect(screen.queryByText('评分完成')).not.toBeInTheDocument();
    expect(screen.queryByText('可归档')).not.toBeInTheDocument();
  });

  it('keeps the source refresh blocker visible even for a scored document', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.export']);
    const reason = '来源配置已变化，请先完成一次成功拉取。';
    installFetch([documentRow], { ...documentDetail(), status: 'ready', readinessMessage: reason });
    render(<AssessmentCenterPage route={route} />);
    const button = await screen.findByRole('button', { name: '归档并打印' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(reason);
    fireEvent.click(screen.getByRole('button', { name: '查看归档受阻原因' }));
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(screen.queryByText('待处理')).not.toBeInTheDocument();
    expect(screen.queryByText('可归档')).not.toBeInTheDocument();
  });

  it('opens readiness details from the archive toolbar without crowding the preview', async () => {
    const reason = '“项目”尚未评分；“项目”缺少加权分；最终加权分数尚未生成';
    installFetch([documentRow], { ...documentDetail(), readinessMessage: reason });
    render(<AssessmentCenterPage route={route} />);
    const trigger = await screen.findByRole('button', { name: '查看归档受阻原因' });
    expect(trigger.closest('.assessment-center__preview-toolbar')).not.toBeNull();
    expect(screen.queryByText('项目')).not.toBeInTheDocument();
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByText('项目')).toBeVisible();
    expect(screen.getByText('尚未评分、缺少加权分')).toBeVisible();
    expect(screen.getByText('最终加权分数尚未生成')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(trigger).toHaveFocus();
  });

  it('removes redundant facts before the preview and guides source correction', async () => {
    const reason = '月度汇总缺少人员关联或员工编号，不能正式归档';
    installFetch([documentRow], { ...documentDetail(), readinessMessage: reason, sourceUrl: 'https://example.feishu.cn/base/Demo?table=tblSummary' });
    render(<AssessmentCenterPage route={route} />);
    fireEvent.click(await screen.findByRole('button', { name: '查看归档受阻原因' }));
    expect(screen.getByText(/考核来源对应关系缺失/)).toBeVisible();
    expect(screen.queryByRole('link', { name: '前往飞书月度汇总' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '核对员工' })).not.toBeInTheDocument();
    expect(screen.queryByText('待完善')).not.toBeInTheDocument();
    expect(screen.queryByText('待处理')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '黄诗敏：2026-10' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('文档信息')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '刷新列表' })).not.toBeInTheDocument();
    expect(screen.getByText(/最近同步/).closest('.ds-page-header__actions')).not.toBeNull();
  });

  it('offers a fallback print link when an already archived export popup is blocked', async () => {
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
      fireEvent.click(await screen.findByRole('button', { name: '归档并打印' }));
      expect(await screen.findByRole('link', { name: '打开打印页' })).toHaveAttribute('href', 'blob:assessment-export#autoprint');
      expect(screen.queryByText('V3')).not.toBeInTheDocument();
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
    await screen.findByText('已归档');
    resolveOld(jsonResponse([]));
    await waitFor(() => expect(screen.getByTitle('黄诗敏：2026-10 月度绩效考核表')).toBeInTheDocument());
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
    fireEvent.click(await screen.findByRole('button', { name: '归档并打印' }));
    fireEvent.click(screen.getByRole('combobox', { name: '选择考核月份' }));
    fireEvent.click(screen.getByRole('option', { name: '2026-09' }));
    await screen.findByTitle('黄诗敏：2026-09 月度绩效考核表');
    expect(screen.getByRole('button', { name: '归档并打印' })).not.toHaveAttribute('aria-busy');
    resolveExport(jsonResponse({ html: '<main>十月归档</main>', fileName: 'october.html', version: 5 }));
    await waitFor(() => expect(screen.getByRole('button', { name: '归档并打印' })).not.toHaveAttribute('aria-busy'));
    expect(screen.queryByRole('link', { name: '打开打印页' })).not.toBeInTheDocument();
    expect(screen.queryByText('V5')).not.toBeInTheDocument();
  });

  it('shows months without pending confirmation or deadline concepts', async () => {
    installFetch([documentRow, { ...documentRow, id: 'DOC-2', month: '2026-09' }]);
    render(<AssessmentCenterPage route={route} />);
    expect(await screen.findByTitle('黄诗敏：2026-10 月度绩效考核表')).toBeVisible();
    expect(screen.queryByText(/待确认|确认截止|未确认/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: '选择考核月份' }));
    expect(screen.getByRole('option', { name: '2026-09' })).toBeVisible();
  });

  it('archives directly and prepares printing without an employee confirmation step', async () => {
    let archived = false;
    const snapshot = () => ({ ...documentDetail(), status: 'ready', canExport: archived, archive: { ...documentDetail().archive, status: archived ? 'archived' : 'unarchived', version: archived ? 2 : 1, canArchive: !archived, contentVersion: 'current-v2' } });
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/assessment/documents')) return jsonResponse([snapshot()]);
      if (path.endsWith('/DOC-1/archive')) { expect(init?.body).toBe(JSON.stringify({ expectedVersion: 'current-v2' })); archived = true; return jsonResponse({ html: '<main>V2</main>', fileName: 'V2.html', version: 2 }); }
      return jsonResponse(snapshot());
    }) as typeof fetch;
    const originalCreate = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:archive-v2');
    try {
      render(<AssessmentCenterPage route={route} />);
      fireEvent.click(await screen.findByRole('button', { name: '归档并打印' }));
      expect(await screen.findByText('已归档')).toBeVisible();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: '打开打印页' })).toHaveAttribute('href', 'blob:archive-v2#autoprint');
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([url]) => String(url).endsWith('/confirm'))).toBe(false);
    } finally { URL.createObjectURL = originalCreate; }
  });

  it('loads and prints the explicitly selected historical archive', async () => {
    const archived = { ...documentDetail(), canExport: true, status: 'ready', archive: { ...documentDetail().archive, version: 2 } };
    installFetch([documentRow], archived);
    const readFetch = globalThis.fetch;
    globalThis.fetch = vi.fn((input, init) => {
      if (String(input).includes('?archiveVersion=1')) return Promise.resolve(jsonResponse({ ...archived, selectedArchiveVersion: 1, previewHtml: '<main>历史 V1</main>' }));
      if (String(input).endsWith('/export')) return Promise.resolve(jsonResponse({ html: '<main>历史 V1</main>', fileName: 'V1.html', version: 1 }));
      return readFetch(input, init);
    });
    const originalCreate = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:archive-v1');
    try {
      render(<AssessmentCenterPage route={route} />);
      fireEvent.click(await screen.findByRole('combobox', { name: '选择归档版本' }));
      fireEvent.click(screen.getByRole('option', { name: /V1（/ }));
      await waitFor(() => expect(document.querySelector('iframe')).toHaveAttribute('srcdoc', '<main>历史 V1</main>'));
      fireEvent.click(screen.getByRole('button', { name: '打印该版本' }));
      await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://assessment.test/api/assessment/documents/DOC-1/export', expect.objectContaining({ body: JSON.stringify({ archiveVersion: 1 }) })));
    } finally { URL.createObjectURL = originalCreate; }
  });

  it('lets HR refresh only the selected month and returns it to unarchived', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.viewAll', 'assessment.confirmation.manage']);
    const archived = { ...documentDetail(), scopes: [], archive: { ...documentDetail().archive, canRefresh: true } };
    installFetch([documentRow], archived);
    const readFetch = globalThis.fetch;
    let refreshed = false;
    globalThis.fetch = vi.fn((input, init) => {
      if (String(input).endsWith('/refresh')) { refreshed = true; expect(init?.body).toBe(JSON.stringify({ expectedVersion: 'current-v1' })); }
      if (refreshed && String(input).includes('/documents/DOC-1')) return Promise.resolve(jsonResponse({ ...archived, archive: { ...archived.archive, status: 'unarchived', canRefresh: false } }));
      return readFetch(input, init);
    });
    render(<AssessmentCenterPage route={route} />);
    fireEvent.click(await screen.findByRole('button', { name: '拉取该月份飞书数据' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('已有归档版本全部保留');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '拉取该月份飞书数据' }));
    expect(await screen.findByText('未归档')).toBeVisible();
    expect(screen.queryByRole('button', { name: '归档并打印' })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '选择归档版本' })).toBeVisible();
  });

  it('does not print until a delayed historical preview has loaded', async () => {
    const archived = { ...documentDetail(), canExport: true, archive: { ...documentDetail().archive, version: 2 } };
    installFetch([documentRow], archived);
    const readFetch = globalThis.fetch;
    let resolveHistory!: (response: Response) => void;
    globalThis.fetch = vi.fn((input, init) => String(input).includes('?archiveVersion=1') ? new Promise<Response>(resolve => { resolveHistory = resolve; }) : readFetch(input, init));
    render(<AssessmentCenterPage route={route} />);
    fireEvent.click(await screen.findByRole('combobox', { name: '选择归档版本' }));
    fireEvent.click(screen.getByRole('option', { name: /V1（/ }));
    expect(screen.queryByRole('button', { name: '打印该版本' })).not.toBeInTheDocument();
    expect(document.querySelector('iframe')).not.toBeInTheDocument();
    resolveHistory(jsonResponse({ ...archived, selectedArchiveVersion: 1, previewHtml: '<main>历史</main>' }));
    expect(await screen.findByRole('button', { name: '打印该版本' })).toBeEnabled();
  });

  it('blocks duplicate archival when the successful archive cannot be read back', async () => {
    const draft = { ...documentDetail(), archive: { ...documentDetail().archive, status: 'unarchived', canArchive: true } };
    installFetch([documentRow], draft);
    const readFetch = globalThis.fetch;
    let archived = false;
    globalThis.fetch = vi.fn((input, init) => {
      if (String(input).endsWith('/archive')) { archived = true; return Promise.resolve(jsonResponse({ html: '<main>归档</main>', fileName: 'V2.html', version: 2 })); }
      if (archived && String(input).endsWith('/documents/DOC-1')) return Promise.reject(new TypeError('network unavailable'));
      return readFetch(input, init);
    });
    const originalCreate = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:saved-archive');
    try {
      render(<AssessmentCenterPage route={route} />);
      fireEvent.click(await screen.findByRole('button', { name: '归档并打印' }));
      expect(await screen.findByText('归档已保存，页面状态读取失败。请重试读取当前归档。')).toBeVisible();
      expect(screen.queryByRole('button', { name: '归档并打印' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '重试' })).toBeEnabled();
      expect(screen.getByRole('link', { name: '打开打印页' })).toHaveAttribute('href', 'blob:saved-archive#autoprint');
    } finally { URL.createObjectURL = originalCreate; }
  });

  it('reads the actual month state after losing a refresh response', async () => {
    const archived = { ...documentDetail(), scopes: [], archive: { ...documentDetail().archive, canRefresh: true } };
    installFetch([documentRow], archived);
    const readFetch = globalThis.fetch;
    let refreshed = false;
    globalThis.fetch = vi.fn((input, init) => {
      if (String(input).endsWith('/refresh')) { refreshed = true; return Promise.reject(new TypeError('lost response')); }
      if (refreshed && String(input).endsWith('/documents/DOC-1')) return Promise.resolve(jsonResponse({ ...archived, archive: { ...archived.archive, status: 'unarchived', canRefresh: false } }));
      return readFetch(input, init);
    });
    render(<AssessmentCenterPage route={route} />);
    fireEvent.click(await screen.findByRole('button', { name: '拉取该月份飞书数据' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '拉取该月份飞书数据' }));
    expect(await screen.findByText('未归档')).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '拉取该月份飞书数据' })).not.toBeInTheDocument();
  });

  it('reloads the document after an archive conflict without creating a print link', async () => {
    const draft = { ...documentDetail(), status: 'ready', archive: { ...documentDetail().archive, status: 'unarchived', canArchive: true } };
    installFetch([documentRow], draft);
    const readFetch = globalThis.fetch;
    let conflicted = false;
    globalThis.fetch = vi.fn((input, init) => {
      if (String(input).endsWith('/archive')) {
        conflicted = true;
        return Promise.resolve(new Response(JSON.stringify({ error: { code: 'ARCHIVE_VERSION_CHANGED', message: '内容已更新，请重试。' } }), { status: 409, headers: { 'content-type': 'application/json' } }));
      }
      if (conflicted && String(input).endsWith('/documents/DOC-1')) return Promise.resolve(jsonResponse({ ...draft, previewHtml: '<main>最新内容</main>' }));
      return readFetch(input, init);
    });
    render(<AssessmentCenterPage route={route} />);
    fireEvent.click(await screen.findByRole('button', { name: '归档并打印' }));
    await waitFor(() => expect(document.querySelector('iframe')).toHaveAttribute('srcdoc', '<main>最新内容</main>'));
    expect(screen.queryByRole('link', { name: '打开打印页' })).not.toBeInTheDocument();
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
    expect(screen.getByText(/最近同步/).nextElementSibling).toBe(screen.getByRole('button', { name: '同步飞书' }));
  });
});
