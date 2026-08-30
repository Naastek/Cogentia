import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimePermissions } from '../../lib/permission';
import { ContentManagementPage } from './ContentManagementPage';

const originalFetch = globalThis.fetch;

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
}

function errorResponse(message: string) {
  return new Response(JSON.stringify({ error: { message } }), { status: 500, headers: { 'content-type': 'application/json' } });
}

const sourceRows = [
  {
    key: 'douyin_open', label: '抖音开放平台', status: 'pending_verification', capability: '账号与自营视频指标',
    availableScopes: [
      { id: 'account', label: '账号基础', description: '账号基本信息、认证信息。' },
      { id: 'video', label: '视频表现', description: '播放量、点赞、分享等。' }
    ],
    readiness: {
      selectedScopes: ['account'],
      checklist: { accountQualified: true, managerPermissionConfirmed: false, materialsPrepared: false, securityCommitmentAccepted: false },
      updatedAt: '2026-08-30T10:00:00.000Z'
    }
  },
  {
    key: 'douyin_shop', label: '抖店', status: 'unconfigured', capability: '商品与订单归因',
    availableScopes: [{ id: 'orders', label: '订单归因', description: '订单与商品归因。' }],
    readiness: { selectedScopes: [], checklist: { accountQualified: false, managerPermissionConfirmed: false, materialsPrepared: false, securityCommitmentAccepted: false } }
  }
];

function renderSources() {
  const route = routeDefinitions.find((item) => item.id === 'content-sources');
  if (!route) throw new Error('content-sources route is missing');
  return render(<ContentManagementPage route={route} />);
}

describe('ContentManagementPage data sources', () => {
  beforeEach(() => {
    clearApiGetCache();
    configureApiClient({ baseUrl: 'http://content.test/api' });
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/sources/douyin_open/readiness')) {
        return jsonResponse({ sourceKey: 'douyin_open', readiness: { ...JSON.parse(String(init?.body)), updatedAt: '2026-08-30T11:00:00.000Z' } });
      }
      if (path.endsWith('/content/sources')) return jsonResponse(sourceRows);
      if (path.endsWith('/content/sync-runs')) return jsonResponse({ rows: [] });
      if (path.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], freshness: {}, coverage: {} });
      if (path.endsWith('/content/videos')) return jsonResponse([]);
      if (path.endsWith('/content/filter-options')) return jsonResponse({});
      return jsonResponse([]);
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    clearApiGetCache();
  });

  it('selects, filters, saves readiness, and keeps empty sync records collapsed without table preferences', async () => {
    setRuntimePermissions(['content.view', 'content.sync.manage']);
    renderSources();

    expect(await screen.findByRole('heading', { name: '抖音开放平台' })).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    const syncRecords = screen.getByText('同步记录').closest('details');
    expect(syncRecords).not.toHaveAttribute('open');
    expect(screen.queryByText('列设置')).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索数据源' }), { target: { value: '抖店' } });
    fireEvent.click(screen.getByRole('button', { name: /抖店/ }));
    expect(await screen.findByRole('heading', { name: '抖店' })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索数据源' }), { target: { value: '开放' } });
    fireEvent.click(screen.getByRole('button', { name: /抖音开放平台/ }));
    const videoScope = await screen.findByRole('checkbox', { name: /视频表现/ });
    fireEvent.click(videoScope);
    fireEvent.click(screen.getByRole('button', { name: '保存准备进度' }));

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://content.test/api/content/sources/douyin_open/readiness',
      expect.objectContaining({ method: 'POST', body: expect.stringContaining('"video"') })
    ));
    fireEvent.click(screen.getByText('同步记录'));
    expect(syncRecords).toHaveAttribute('open');
    expect(screen.getByText('暂无同步记录')).toBeInTheDocument();
  });

  it('shows a clear read-only reason and does not permit saving without content.sync.manage', async () => {
    setRuntimePermissions(['content.view']);
    renderSources();

    expect(await screen.findByText('当前为只读权限')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存准备进度' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /账号基础/ })).toBeDisabled();
  });

  it('clears a failed load error when retrying sources succeeds', async () => {
    let sourceAttempts = 0;
    setRuntimePermissions(['content.view', 'content.sync.manage']);
    globalThis.fetch = vi.fn(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/sources')) {
        sourceAttempts += 1;
        return sourceAttempts === 1 ? errorResponse('数据源服务暂不可用') : jsonResponse(sourceRows);
      }
      if (path.endsWith('/content/sync-runs')) return jsonResponse({ rows: [] });
      if (path.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], freshness: {}, coverage: {} });
      if (path.endsWith('/content/videos')) return jsonResponse([]);
      if (path.endsWith('/content/filter-options')) return jsonResponse({});
      return jsonResponse([]);
    }) as typeof fetch;

    renderSources();
    expect(await screen.findByText('数据源状态无法加载')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    expect(await screen.findByRole('heading', { name: '抖音开放平台' })).toBeInTheDocument();
    expect(screen.queryByText('数据源状态无法加载')).not.toBeInTheDocument();
  });
});
