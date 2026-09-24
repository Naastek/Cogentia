import { fireEvent, render, screen } from '@testing-library/react';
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
  score: null, qualified: null, updatedAt: '2026-10-01T09:00:00.000Z', archiveVersion: null, canExport: false
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), { status, headers: { 'content-type': 'application/json' } });
}

function documentDetail() {
  return { ...documentRow, employeeNo: 'GH00029', hireDate: null, previewHtml: '<main>三页文档</main>', sourceUpdatedAt: '2026-10-01T09:00:00.000Z' };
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
    expect(recordSelect).toHaveTextContent('2026-10 · 待完善 · 0 分');
    fireEvent.click(recordSelect);
    fireEvent.click(screen.getByRole('option', { name: '2026-09 · 待完善 · 0 分' }));

    expect(await screen.findByRole('heading', { name: '黄诗敏 · 2026-09' })).toBeInTheDocument();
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

    expect(await screen.findByRole('heading', { name: '蔡燕 · 2026-09' })).toBeInTheDocument();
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
    expect(await screen.findByRole('heading', { name: '间接成员 · 2026-10' })).toBeInTheDocument();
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
    expect(screen.getByText('评分完成')).toBeInTheDocument();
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
    expect(screen.getByText('待处理')).toBeInTheDocument();
    expect(screen.queryByText('可归档')).not.toBeInTheDocument();
  });

  it('collapses long readiness details without discarding the source reasons', async () => {
    const reason = '项目尚未评分；'.repeat(30);
    installFetch([documentRow], { ...documentDetail(), readinessMessage: reason });
    render(<AssessmentCenterPage route={route} />);
    const disclosure = await screen.findByRole('button', { name: '查看待处理事项' });
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
    fireEvent.click(disclosure);
    expect(screen.getByText(reason)).toBeVisible();
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  });
});
