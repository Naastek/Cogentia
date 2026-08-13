import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimeUser } from '../../lib/permission';
import { ApiKeysPage } from './CorePages';

const originalFetch = globalThis.fetch;
const requestedUrls: string[] = [];

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' }, status });
}

describe('IntegrationCenterPage', () => {
  beforeEach(() => {
    requestedUrls.length = 0;
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      requestedUrls.push(url.toString());
      if (url.pathname.endsWith('/integration/api-keys')) return jsonResponse([]);
      if (url.pathname.endsWith('/integration/api-access-logs')) return jsonResponse([]);
      return jsonResponse([]);
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimeUser(undefined);
  });

  it('lets a built-in system administrator start the guided internal AI setup even before legacy permissions are backfilled', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-ai-analysis');
    if (!route) throw new Error('integration-ai-analysis route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });

    render(<ApiKeysPage route={route} />);
    await waitFor(() => expect(screen.queryByText('加载中')).not.toBeInTheDocument());
    expect(requestedUrls).toEqual(expect.arrayContaining([
      expect.stringContaining('/integration/api-keys?purpose=internal_ai'),
      expect.stringContaining('/integration/api-access-logs?limit=100&purpose=internal_ai')
    ]));

    expect(screen.getByRole('heading', { name: '配置内部 AI 数据分析' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'AI 数据分析（内部）' })).toBeInTheDocument();
    const start = screen.getByRole('button', { name: '开始配置' });
    expect(start).toBeEnabled();
    fireEvent.click(start);
    expect(screen.getByText('第 1 步，共 3 步 · 确认数据范围')).toBeInTheDocument();
    expect(screen.getByText('明确排除')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('第 2 步，共 3 步 · 创建内部凭证');
    expect(await screen.findByLabelText('AI 工具名称')).toHaveValue('龙虾销售数据读取');
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('第 3 步，共 3 步 · 复核并创建');
  });

  it('separates external API setup and explains the recovery path for a read-only role', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-VIEW', roleId: 'marketing_manager', name: '查看员', label: '市场经理', permissions: ['api.view'], source: 'real' });

    render(<ApiKeysPage route={route} />);
    expect(await screen.findByText('当前账号只有查看权限')).toBeInTheDocument();
    expect(screen.getByText(/需要“外部 API 接入—管理”权限/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '开始配置' })).toBeDisabled();
    expect(screen.getByRole('heading', { name: '配置对外 API' })).toBeInTheDocument();
    expect(screen.getByText('暂无对外 API 密钥')).toBeInTheDocument();
  });

  it('uses the current user as caller and defaults new external keys to one year', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '王钧宇', label: '系统管理员', permissions: ['api.view'], source: 'real' });

    render(<ApiKeysPage route={route} />);
    await waitFor(() => expect(screen.queryByText('加载中')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '开始配置' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));

    expect(screen.getByLabelText('调用方')).toHaveValue('王钧宇');
    expect(screen.getByLabelText('凭证名称')).toHaveValue('王钧宇 的 API 密钥');
    expect(screen.getByRole('combobox', { name: '密钥有效期' })).toHaveTextContent('365 天');
    expect(screen.getByRole('dialog')).toHaveTextContent('每个用户最多同时保留 3 个有效 API 密钥');
  });
});
