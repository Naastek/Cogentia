import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimeUser } from '../../lib/permission';
import { ApiKeysPage } from './CorePages';
import { integrationSalesMetricsEndpoint } from '../../api/services/integrationApiKeys';

const originalFetch = globalThis.fetch;
const originalClipboard = navigator.clipboard;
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
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: originalClipboard });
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
    await waitFor(() => expect(screen.getByRole('button', { name: '开始配置' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '开始配置' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));

    expect(screen.getByLabelText('调用方')).toHaveValue('王钧宇');
    expect(screen.getByLabelText('凭证名称')).toHaveValue('王钧宇 的 API 密钥');
    expect(screen.getByRole('combobox', { name: '密钥有效期' })).toHaveTextContent('365 天');
    expect(screen.getByRole('dialog')).toHaveTextContent('每个用户最多同时保留 3 个有效 API 密钥');
  });

  it('copies one complete one-time access prompt after creating a key', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-ai-analysis');
    if (!route) throw new Error('integration-ai-analysis route is missing');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    configureApiClient({ baseUrl: 'https://api.example.test/cogentia/api' });
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/integration/api-keys') && init?.method === 'POST') {
        return jsonResponse({
          id: 'APIK-PROMPT',
          name: '龙虾销售数据读取',
          purpose: 'internal_ai',
          keyPrefix: 'cog_sk_prompt',
          secret: 'cog_sk_prompt_EXAMPLE_SECRET',
          scopes: ['sales.metrics.read', 'inventory.read', 'goods.sales.read'],
          status: 'active',
          createdByUserId: 'U-ADMIN',
          createdByName: '管理员',
          createdAt: '2026-08-13T00:00:00.000Z',
          expiresAt: '2027-08-13T00:00:00.000Z',
          lastUsedAt: null,
          revokedAt: null,
          revokedByName: null
        }, 201);
      }
      if (url.pathname.endsWith('/integration/api-keys')) return jsonResponse([]);
      if (url.pathname.endsWith('/integration/api-access-logs')) return jsonResponse([]);
      return jsonResponse([]);
    }) as typeof fetch;

    render(<ApiKeysPage route={route} />);
    await waitFor(() => expect(screen.queryByText('加载中')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '开始配置' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '创建凭证' }));

    const prompt = await screen.findByLabelText('完整接入 Prompt（含密钥，仅显示一次）');
    const promptValue = (prompt as HTMLTextAreaElement).value;
    expect(promptValue).toContain('https://api.example.test/cogentia/api/external/v1/sales-metrics');
    expect(promptValue).toContain('https://api.example.test/cogentia/api/external/v1/inventory');
    expect(promptValue).toContain('https://api.example.test/cogentia/api/external/v1/goods-sales');
    expect(promptValue).toContain('goods-sales 为空不能直接推断货品档案');
    expect(promptValue).toContain('current_dynamic_sales');
    expect(promptValue).toContain('https://api.example.test/cogentia/api/external/v1/capabilities');
    expect(promptValue).toContain('X-API-Key: cog_sk_prompt_EXAMPLE_SECRET');
    expect(promptValue).toContain('不要向用户索要 Cogentia 用户名或密码');
    expect(promptValue).toContain('meta.apiContract.version');
    expect(promptValue).toContain('作为本地长期功能保留');

    fireEvent.click(screen.getByRole('button', { name: '复制完整接入说明' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('cog_sk_prompt_EXAMPLE_SECRET')));
    expect(screen.getByText('完整接入说明已复制，可直接发送给已授权调用方。')).toBeInTheDocument();
  });

  it('uses the configured public API base for both deployed and local endpoints', () => {
    configureApiClient({ baseUrl: '/cogentia/api' });
    expect(integrationSalesMetricsEndpoint('https://example.test'))
      .toBe('https://example.test/cogentia/api/external/v1/sales-metrics');
    configureApiClient({ baseUrl: '/api' });
    expect(integrationSalesMetricsEndpoint('http://127.0.0.1:18081'))
      .toBe('http://127.0.0.1:18081/api/external/v1/sales-metrics');
  });

  it('labels legacy sales-only keys without claiming the new inventory scopes', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/integration/api-keys')) return jsonResponse([{
        id: 'APIK-LEGACY', name: '旧销售密钥', purpose: 'external_api', keyPrefix: 'cog_sk_legacy',
        scopes: ['sales.metrics.read'], status: 'active', createdByUserId: 'U-ADMIN', createdByName: '管理员',
        createdAt: '2026-08-01T00:00:00.000Z', expiresAt: '2027-08-01T00:00:00.000Z', lastUsedAt: null,
        revokedAt: null, revokedByName: null
      }]);
      if (url.pathname.endsWith('/integration/api-access-logs')) return jsonResponse([]);
      return jsonResponse([]);
    }) as typeof fetch;
    render(<ApiKeysPage route={route} />);
    expect(await screen.findByText('销售汇总（旧密钥，需重建以读取库存与货品销售）')).toBeInTheDocument();
  });

  it('shows service integration instructions instead of an AI prompt for an external API key', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input), 'http://127.0.0.1');
      if (url.pathname.endsWith('/integration/api-keys') && init?.method === 'POST') {
        return jsonResponse({
          id: 'APIK-EXTERNAL',
          name: '订单系统接入',
          purpose: 'external_api',
          keyPrefix: 'cog_sk_external',
          secret: 'cog_sk_external_EXAMPLE_SECRET',
          scopes: ['sales.metrics.read', 'inventory.read', 'goods.sales.read'],
          status: 'active',
          createdByUserId: 'U-ADMIN',
          createdByName: '管理员',
          createdAt: '2026-08-13T00:00:00.000Z',
          expiresAt: '2027-08-13T00:00:00.000Z',
          lastUsedAt: null,
          revokedAt: null,
          revokedByName: null
        }, 201);
      }
      if (url.pathname.endsWith('/integration/api-keys')) return jsonResponse([]);
      if (url.pathname.endsWith('/integration/api-access-logs')) return jsonResponse([]);
      return jsonResponse([]);
    }) as typeof fetch;

    render(<ApiKeysPage route={route} />);
    await waitFor(() => expect(screen.queryByText('加载中')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '开始配置' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.change(screen.getByLabelText('凭证名称'), { target: { value: '订单系统接入' } });
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '创建凭证' }));

    const instructions = await screen.findByLabelText('完整 API 接入说明（含密钥，仅显示一次）');
    expect((instructions as HTMLTextAreaElement).value).toContain("curl --get 'http://127.0.0.1:8787/api/external/v1/capabilities'");
    expect((instructions as HTMLTextAreaElement).value).not.toContain('回答经营数据问题');
  });
});
