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

function installFetch(documents: unknown[] | (() => Response)) {
  globalThis.fetch = vi.fn(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/assessment/documents')) {
      return typeof documents === 'function' ? documents() : jsonResponse(documents);
    }
    if (path.endsWith('/assessment/documents/DOC-1')) return jsonResponse(documentDetail());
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

  it('keeps an incomplete document unavailable for print export even when export permission exists', async () => {
    setRuntimePermissions(['assessment.view', 'assessment.export']);
    installFetch([documentRow]);
    render(<AssessmentCenterPage route={route} />);
    const button = await screen.findByRole('button', { name: '打印归档 / 另存 PDF' });
    expect(button).toBeDisabled();
    expect(screen.getByText('归档条件')).toBeInTheDocument();
    expect(document.querySelector('iframe')).toHaveAttribute('sandbox', 'allow-scripts');
    expect(screen.getByText(/内容较多时自动续页/)).toBeInTheDocument();
  });
});
