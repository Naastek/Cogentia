import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { getNotifications, resetNotificationsForTests } from '../../design-system';
import { setRuntimeUser } from '../../lib/permission';
import { ApiKeysPage } from './CorePages';
import { integrationMcpEndpoint } from '../../api/services/integrationApiKeys';

const originalFetch = globalThis.fetch;
const originalClipboard = navigator.clipboard;
const requestedUrls: string[] = [];

async function expectFloatingNotification(text: string) {
  await waitFor(() => expect(getNotifications().some((notice) => String(notice.message).includes(text))).toBe(true));
}
const scopeCatalog = [
  { id: 'users.read', label: '用户列表', description: '用户姓名、角色与启用状态。', sensitive: false, grantable: true },
  { id: 'products.read', label: '产品档案', description: '产品基础档案。', sensitive: false, grantable: true },
  { id: 'costs.read', label: '成本版本', description: '产品最新成本版本。', sensitive: true, grantable: true },
  { id: 'goods.read', label: '货品档案', description: '货品基础档案。', sensitive: false, grantable: true },
  { id: 'sales.metrics.read', label: '销售汇总', description: '销售额和销量。', sensitive: true, grantable: true },
  { id: 'inventory.read', label: '库存与货值', description: '库存数量与货值。', sensitive: true, grantable: true },
  { id: 'goods.sales.read', label: '货品销售', description: '货品销售汇总。', sensitive: true, grantable: true },
  { id: 'content.read', label: '内容数据', description: '规范视频、账号、播放和互动。', sensitive: false, grantable: true },
  { id: 'content.metrics.read', label: '内容敏感指标', description: '投流、支付和 ROI。', sensitive: true, grantable: true, requiresScopes: ['content.read'] }
];

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' }, status });
}

describe('IntegrationCenterPage', () => {
  beforeEach(() => {
    resetNotificationsForTests();
    requestedUrls.length = 0;
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      requestedUrls.push(url.toString());
      if (url.pathname.endsWith('/integration/api-key-scopes')) return jsonResponse(scopeCatalog);
      if (url.pathname.endsWith('/integration/api-keys')) return jsonResponse([]);
      if (url.pathname.endsWith('/integration/api-access-logs')) return jsonResponse([]);
      return jsonResponse([]);
    }) as typeof fetch;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.fetch = originalFetch;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: originalClipboard });
    setRuntimeUser(undefined);
  });

  it('retrieves an existing own key on demand and clears the secret when the dialog closes', async () => {
    setRuntimeUser({ id: 'U-VIEW', roleId: 'marketing_manager', name: '本人', label: '市场经理', permissions: ['api.view'], source: 'real' });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const before = globalThis.fetch;
    let reads = 0;
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.split('?')[0].endsWith('/integration/api-keys')) return jsonResponse([
        { id: 'OWN', name: '自己的凭证', purpose: 'external_api', status: 'active', createdByUserId: 'U-VIEW', secretAvailable: true, scopes: ['products.read'], expiresAt: '2099-01-01', keyPrefix: 'own' },
        { id: 'OTHER', name: '其他人的凭证', purpose: 'external_api', status: 'active', createdByUserId: 'U-OTHER', secretAvailable: true, scopes: ['products.read'], expiresAt: '2099-01-01', keyPrefix: 'other' }
      ]);
      if (url.endsWith('/OWN/secret')) { reads += 1; return jsonResponse({ secret: 'cog_sk_OWN_TEST_SECRET' }); }
      return before(input, init);
    }) as typeof fetch;
    render(<ApiKeysPage route={routeDefinitions.find((item) => item.id === 'integration-external-api')!} />);
    await screen.findByText('自己的凭证');
    expect(reads).toBe(0);
    expect(screen.getAllByRole('button', { name: '查看密钥' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '查看密钥' }));
    await waitFor(() => expect(screen.getByLabelText('本人 API 密钥')).toHaveValue('cog_sk_OWN_TEST_SECRET'));
    expect(screen.getByLabelText('本人 API 密钥')).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: '复制完整配置（含密钥）' }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(JSON.parse(writeText.mock.calls[0][0]).mcpServers.cogentia.headers['X-API-Key']).toBe('cog_sk_OWN_TEST_SECRET');
    fireEvent.click(screen.getByRole('button', { name: '显示密钥' }));
    expect(screen.getByLabelText('本人 API 密钥')).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(screen.queryByDisplayValue('cog_sk_OWN_TEST_SECRET')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看密钥' }));
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.getByLabelText('本人 API 密钥')).toHaveAttribute('type', 'password');
  });

  it('lets the owner supplement a legacy secret and subsequently retrieve it', async () => {
    setRuntimeUser({ id: 'U-VIEW', roleId: 'marketing_manager', name: '本人', label: '市场经理', permissions: ['api.view'], source: 'real' });
    const before = globalThis.fetch;
    let storeBody: unknown;
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.split('?')[0].endsWith('/integration/api-keys')) return jsonResponse([{ id: 'OLD', name: '旧凭证', purpose: 'external_api', status: 'active', createdByUserId: 'U-VIEW', secretAvailable: false, scopes: ['products.read'], expiresAt: '2099-01-01', keyPrefix: 'old' }]);
      if (url.endsWith('/OLD/secret/store')) { storeBody = JSON.parse(String(init?.body)); return jsonResponse({ id: 'OLD', secretAvailable: true }); }
      if (url.endsWith('/OLD/secret')) return jsonResponse({ secret: 'legacy-secret' });
      return before(input, init);
    }) as typeof fetch;
    render(<ApiKeysPage route={routeDefinitions.find((item) => item.id === 'integration-external-api')!} />);
    fireEvent.click(await screen.findByRole('button', { name: '查看密钥' }));
    expect(screen.getByText(/无法恢复原文/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('本人 API 密钥'), { target: { value: 'legacy-secret' } });
    fireEvent.click(screen.getByRole('button', { name: '验证并补存密钥' }));
    await screen.findByRole('button', { name: '复制完整配置（含密钥）' });
    expect(storeBody).toEqual({ secret: 'legacy-secret' });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('button', { name: '查看密钥' }));
    await waitFor(() => expect(screen.getByLabelText('本人 API 密钥')).toHaveValue('legacy-secret'));
    expect(screen.queryByRole('button', { name: '验证并补存密钥' })).not.toBeInTheDocument();
  });

  it('copies the MCP template from the page without creating a key or marking a connection verified', async () => {
    setRuntimeUser({ id: 'U-VIEW', roleId: 'marketing_manager', name: '查看员', label: '市场经理', permissions: ['api.view'], source: 'real' });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<ApiKeysPage route={routeDefinitions.find((item) => item.id === 'integration-external-api')!} />);
    await waitFor(() => expect(screen.queryByText('加载中')).not.toBeInTheDocument());
    const requestsBeforeCopy = [...requestedUrls];
    fireEvent.click(screen.getByRole('button', { name: '复制接入配置' }));
    fireEvent.click(screen.getByRole('button', { name: '复制配置模板' }));
    await expectFloatingNotification('MCP 配置模板已复制');
    expect(JSON.parse(writeText.mock.calls[0][0]).mcpServers.cogentia.headers['X-API-Key']).toBe('<API_KEY>');
    expect(screen.queryByText('已连接', { exact: true })).not.toBeInTheDocument();
    expect(requestedUrls).toEqual(requestsBeforeCopy);
    expect(screen.getByRole('button', { name: '新建接入凭证' })).toBeDisabled();
  });

  it('keeps the JSON available for manual copy when clipboard access fails', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    render(<ApiKeysPage route={routeDefinitions.find((item) => item.id === 'integration-external-api')!} />);
    fireEvent.click(screen.getByRole('button', { name: '复制接入配置' }));
    fireEvent.click(screen.getByRole('button', { name: '复制配置模板' }));
    const prompt = await screen.findByRole('textbox', { name: 'MCP JSON 配置' });
    expect(prompt).toBeVisible();
    expect((prompt as HTMLTextAreaElement).value).toContain('<API_KEY>');
    await expectFloatingNotification('浏览器未允许复制');
  });

  it('offers secret-free MCP setup for existing keys without creating or migrating daily-report credentials', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api')!;
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<ApiKeysPage route={route} />);
    expect(screen.getByLabelText('MCP 地址')).toHaveValue('http://127.0.0.1:8787/api/external/v1/mcp');
    expect(screen.queryByText('只读数据边界')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新建凭证' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '连接与验证' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '复制接入配置' }));
    const instructions = screen.getByRole('textbox', { name: 'MCP JSON 配置' }) as HTMLTextAreaElement;
    expect(instructions.value).toContain('<API_KEY>');
    expect(within(screen.getByRole('dialog', { name: 'MCP 接入配置' })).queryByText('核对访问记录')).not.toBeInTheDocument();
    expect(instructions.value).not.toContain('cog_sk_');
    fireEvent.click(within(screen.getByRole('dialog', { name: 'MCP 接入配置' })).getByRole('button', { name: '复制配置模板' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(instructions.value));
    expect(requestedUrls.every((url) => !url.includes('/revoke') && !url.includes('/scopes?'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'MCP 接入配置' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '连接与验证' }));
    expect(screen.getByRole('list', { name: '连接验证步骤' })).toHaveTextContent('核对访问记录');
    const requestsBeforeRefresh = requestedUrls.length;
    fireEvent.click(screen.getByRole('button', { name: '刷新验证与访问记录' }));
    await waitFor(() => expect(requestedUrls.length).toBeGreaterThan(requestsBeforeRefresh));
  });

  it('lets a built-in system administrator start the guided internal AI setup even before legacy permissions are backfilled', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-ai-analysis');
    if (!route) throw new Error('integration-ai-analysis route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });

    render(<ApiKeysPage route={route} />);
    await waitFor(() => expect(screen.queryByText('加载中')).not.toBeInTheDocument());
    expect(requestedUrls).toEqual(expect.arrayContaining([
      expect.stringContaining('/integration/api-keys?purpose=internal_ai'),
      expect.stringContaining('/integration/api-access-logs?page=1&pageSize=100&purpose=internal_ai')
    ]));

    expect(screen.getByRole('heading', { name: '配置 MCP 接入' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'AI 集成' })).toBeInTheDocument();
    const start = screen.getByRole('button', { name: '新建接入凭证' });
    expect(start).toBeEnabled();
    fireEvent.click(start);
    expect(screen.getByText('第 1 步，共 3 步 · 确认数据范围')).toBeInTheDocument();
    expect(screen.getByText('该接入固定为只读，不会创建、修改或删除 Cogentia 业务数据。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('第 2 步，共 3 步 · 创建接入凭证');
    expect(await screen.findByLabelText('AI 工具名称')).toHaveValue('AI 经营数据读取');
    expect(screen.getByRole('combobox', { name: '密钥有效期' })).toHaveTextContent('90 天');
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('第 3 步，共 3 步 · 创建并复制');
  });

  it('separates external API setup and explains the recovery path for a read-only role', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-VIEW', roleId: 'marketing_manager', name: '查看员', label: '市场经理', permissions: ['api.view'], source: 'real' });

    render(<ApiKeysPage route={route} />);
    expect(await screen.findByText('当前账号只有查看权限')).toBeInTheDocument();
    expect(screen.getByText(/需要“外部数据接入—管理”权限/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建接入凭证' })).toBeDisabled();
    expect(screen.getByRole('heading', { name: '配置 MCP 接入' })).toBeInTheDocument();
    expect(screen.getByText('暂无外部系统凭证')).toBeInTheDocument();
  });

  it('keeps the API scope chooser readable inside a bounded wide modal', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });

    render(<ApiKeysPage route={route} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '新建接入凭证' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '新建接入凭证' }));

    const dialog = screen.getByRole('dialog', { name: '配置 MCP 接入' });
    expect(dialog).toHaveClass('ds-overlay-surface--modal-lg');

    const styles = readFileSync(`${process.cwd()}/src/features/core/CorePages.css`, 'utf8');
    const modalShellRule = styles.match(/\.core-page__modal-shell\.core-page__integration-modal-shell\s*\{([^}]*)\}/)?.[1] ?? '';
    const scopeCardRule = styles.match(/\.core-page__integration-scope-list \.ds-field\s*\{([^}]*)\}/)?.[1] ?? '';
    const scopeDescriptionRule = styles.match(/\.core-page__integration-scope-list \.ds-value\s*\{([^}]*)\}/)?.[1] ?? '';

    expect(modalShellRule).toContain('grid-template-rows: minmax(0, 1fr) auto');
    expect(scopeCardRule).toContain('display: grid');
    expect(scopeCardRule).toContain('grid-template-columns: auto minmax(0, 1fr)');
    expect(scopeDescriptionRule).toContain('white-space: normal');
    expect(scopeDescriptionRule).toContain('overflow-wrap: anywhere');
  });

  it('selects and removes the base content scope together with sensitive content metrics', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });

    render(<ApiKeysPage route={route} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '新建接入凭证' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '新建接入凭证' }));
    const content = screen.getByRole('checkbox', { name: /^内容数据 / });
    const sensitive = screen.getByRole('checkbox', { name: /^内容敏感指标 / });
    expect(content).not.toBeChecked();
    expect(sensitive).not.toBeChecked();

    fireEvent.click(sensitive);
    expect(sensitive).toBeChecked();
    expect(content).toBeChecked();
    expect(screen.getByText(/同时选择内容数据/)).toBeInTheDocument();

    fireEvent.click(content);
    expect(content).not.toBeChecked();
    expect(sensitive).not.toBeChecked();
  });

  it('uses the current user as caller and defaults new external keys to one year', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '王钧宇', label: '系统管理员', permissions: ['api.view'], source: 'real' });

    render(<ApiKeysPage route={route} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '新建接入凭证' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '新建接入凭证' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));

    expect(screen.queryByLabelText('调用方')).not.toBeInTheDocument();
    expect(screen.getByLabelText('凭证名称')).toHaveValue('王钧宇 的接入凭证');
    expect(screen.getByRole('combobox', { name: '密钥有效期' })).toHaveTextContent('365 天');
    expect(screen.getByRole('dialog')).toHaveTextContent('每个用户最多同时保留 3 个有效 API 密钥');
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('调用方王钧宇');
  });

  it('copies the one-time credential with MCP configuration and clears it when closed', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-ai-analysis');
    if (!route) throw new Error('integration-ai-analysis route is missing');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    configureApiClient({ baseUrl: 'https://api.example.test/cogentia/api' });
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    let createdScopes: string[] = [];
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/integration/api-key-scopes')) return jsonResponse(scopeCatalog);
      if (url.pathname.endsWith('/integration/api-keys') && init?.method === 'POST') {
        createdScopes = JSON.parse(String(init.body)).scopes as string[];
        return jsonResponse({
          id: 'APIK-PROMPT',
          name: 'Claw Config 数据读取',
          purpose: 'internal_ai',
          keyPrefix: 'cog_sk_prompt',
          secret: 'cog_sk_prompt_EXAMPLE_SECRET',
          scopes: ['goods.read', 'sales.metrics.read', 'inventory.read', 'goods.sales.read'],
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
    fireEvent.click(screen.getByRole('button', { name: '新建接入凭证' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '创建并复制配置' }));
    expect(createdScopes).toEqual(['sales.metrics.read', 'inventory.read']);

    const secret = await screen.findByLabelText('API 密钥');
    expect(secret).toHaveValue('cog_sk_prompt_EXAMPLE_SECRET');
    const prompt = await screen.findByLabelText('MCP JSON 配置');
    const promptValue = (prompt as HTMLTextAreaElement).value;
    expect(JSON.parse(promptValue).mcpServers.cogentia).toEqual({
      type: 'http',
      url: 'https://api.example.test/cogentia/api/external/v1/mcp',
      headers: { 'X-API-Key': 'cog_sk_prompt_EXAMPLE_SECRET' }
    });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(promptValue));
    fireEvent.click(screen.getByRole('button', { name: '仅复制密钥' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('cog_sk_prompt_EXAMPLE_SECRET'));
    fireEvent.click(within(screen.getByRole('dialog', { name: '接入凭证已创建' })).getByRole('button', { name: '复制完整配置（含密钥）' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(promptValue));
    await expectFloatingNotification('完整 MCP 配置已复制，包含密钥。');
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '复制接入配置' }));
    expect((screen.getByLabelText('MCP JSON 配置') as HTMLTextAreaElement).value).not.toContain('cog_sk_prompt_EXAMPLE_SECRET');
  });

  it('uses the configured public API base for both deployed and local endpoints', () => {
    configureApiClient({ baseUrl: '/cogentia/api' });
    expect(integrationMcpEndpoint('https://example.test'))
      .toBe('https://example.test/cogentia/api/external/v1/mcp');
    configureApiClient({ baseUrl: '/api' });
    expect(integrationMcpEndpoint('http://127.0.0.1:18081'))
      .toBe('http://127.0.0.1:18081/api/external/v1/mcp');
  });

  it('labels legacy sales-only keys without claiming the new inventory scopes', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/integration/api-key-scopes')) return jsonResponse(scopeCatalog);
      if (url.pathname.endsWith('/integration/api-keys')) return jsonResponse([{
        id: 'APIK-LEGACY', name: '旧销售密钥', purpose: 'external_api', keyPrefix: 'cog_sk_legacy',
        scopes: ['sales.metrics.read', 'future.data.read'], status: 'active', createdByUserId: 'U-ADMIN', createdByName: '管理员',
        createdAt: '2026-08-01T00:00:00.000Z', expiresAt: '2027-08-01T00:00:00.000Z', lastUsedAt: null,
        revokedAt: null, revokedByName: null
      }]);
      if (url.pathname.endsWith('/integration/api-access-logs')) return jsonResponse([]);
      return jsonResponse([]);
    }) as typeof fetch;
    render(<ApiKeysPage route={route} />);
    expect(await screen.findByText('销售汇总、未识别权限：future.data.read')).toBeInTheDocument();
  });

  it('explains readable API scopes and deletes a revoked key after confirmation', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/integration/api-key-scopes')) return jsonResponse(scopeCatalog);
      if (url.pathname.endsWith('/integration/api-keys/APIK-REVOKED') && init?.method === 'DELETE') {
        return jsonResponse({ id: 'APIK-REVOKED' });
      }
      if (url.pathname.endsWith('/integration/api-keys')) return jsonResponse([{
        id: 'APIK-REVOKED', name: '已停用接入', purpose: 'external_api', keyPrefix: 'cog_sk_revoked',
        scopes: ['sales.metrics.read', 'inventory.read', 'goods.sales.read'], status: 'revoked',
        createdByUserId: 'U-ADMIN', createdByName: '管理员', createdAt: '2026-08-01T00:00:00.000Z',
        expiresAt: '2027-08-01T00:00:00.000Z', lastUsedAt: null, revokedAt: '2026-08-02T00:00:00.000Z',
        revokedByName: '管理员'
      }]);
      if (url.pathname.endsWith('/integration/api-access-logs')) return jsonResponse([]);
      return jsonResponse([]);
    }) as typeof fetch;

    render(<ApiKeysPage route={route} />);
    expect(await screen.findByText('销售汇总、库存与货值、货品销售（只读）')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '全部接入凭证' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('已停用接入'));
    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('历史访问记录仍会保留用于审计');
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(screen.queryByText('已停用接入')).not.toBeInTheDocument());
    await expectFloatingNotification('已停用接入 已从密钥列表删除；历史访问记录仍保留。');
  });

  it('shows every key to a system administrator and edits an active key scope in place', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    const keys = [
      {
        id: 'APIK-EXTERNAL-EDIT', name: '外部仓库接入', purpose: 'external_api', keyPrefix: 'cog_sk_external',
        scopes: ['inventory.read'], status: 'active', createdByUserId: 'U-ADMIN', createdByName: '管理员',
        createdAt: '2026-08-01T00:00:00.000Z', expiresAt: '2027-08-01T00:00:00.000Z', lastUsedAt: null,
        revokedAt: null, revokedByName: null
      },
      {
        id: 'APIK-INTERNAL', name: '内部分析接入', purpose: 'internal_ai', keyPrefix: 'cog_sk_internal',
        scopes: ['sales.metrics.read'], status: 'active', createdByUserId: 'U-ADMIN', createdByName: '管理员',
        createdAt: '2026-08-01T00:00:00.000Z', expiresAt: '2027-08-01T00:00:00.000Z', lastUsedAt: null,
        revokedAt: null, revokedByName: null
      }
    ];
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input));
      requestedUrls.push(url.toString());
      if (url.pathname.endsWith('/integration/api-key-scopes')) return jsonResponse(scopeCatalog);
      if (url.pathname.endsWith('/integration/api-keys/APIK-EXTERNAL-EDIT/scopes') && init?.method === 'PATCH') {
        return jsonResponse({ ...keys[0], scopes: ['products.read', 'inventory.read'] });
      }
      if (url.pathname.endsWith('/integration/api-keys')) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        return jsonResponse(keys);
      }
      if (url.pathname.endsWith('/integration/api-access-logs')) return jsonResponse([]);
      return jsonResponse([]);
    }) as typeof fetch;

    render(<ApiKeysPage route={route} />);
    expect(await screen.findByRole('heading', { name: '全部接入凭证' })).toBeInTheDocument();
    const externalKey = await screen.findByText('外部仓库接入');
    expect(await screen.findByText('内部分析接入')).toBeInTheDocument();
    expect(requestedUrls.some((url) => url.includes('/integration/api-keys?purpose='))).toBe(false);

    fireEvent.click(externalKey);
    fireEvent.click(await screen.findByRole('button', { name: '权限' }));
    expect(await screen.findByRole('dialog', { name: '修改可读取数据' })).toBeInTheDocument();
    const productsScope = await screen.findByRole('checkbox', { name: /^产品档案 / });
    expect(productsScope).not.toBeChecked();
    fireEvent.click(productsScope);
    fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
    await expectFloatingNotification('外部仓库接入 的可读取数据已更新，后续请求立即按新权限执行。');
    expect(screen.getByText('产品档案、库存与货值（只读）')).toBeInTheDocument();
  });

  it('does not claim an all-key view when a system administrator is restricted to the external API page', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({
      id: 'U-ADMIN', roleId: 'system_admin', name: '受限管理员', label: '系统管理员', permissions: ['api.view'],
      visiblePages: ['integration.external-api'], source: 'real'
    });
    render(<ApiKeysPage route={route} />);
    await waitFor(() => expect(requestedUrls).toEqual(expect.arrayContaining([
      expect.stringContaining('/integration/api-keys?purpose=external_api'),
      expect.stringContaining('/integration/api-access-logs?page=1&pageSize=100&purpose=external_api')
    ])));
    expect(screen.getByRole('heading', { name: '外部系统凭证' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '全部接入凭证' })).not.toBeInTheDocument();
  });

  it('shows service integration instructions instead of an AI prompt for an external API key', async () => {
    const route = routeDefinitions.find((item) => item.id === 'integration-external-api');
    if (!route) throw new Error('integration-external-api route is missing');
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input), 'http://127.0.0.1');
      if (url.pathname.endsWith('/integration/api-key-scopes')) return jsonResponse(scopeCatalog);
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
    fireEvent.click(screen.getByRole('button', { name: '新建接入凭证' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.change(screen.getByLabelText('凭证名称'), { target: { value: '订单系统接入' } });
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '创建并复制配置' }));

    expect(await screen.findByLabelText('API 密钥')).toHaveValue('cog_sk_external_EXAMPLE_SECRET');
    const instructions = await screen.findByLabelText('MCP JSON 配置');
    expect((instructions as HTMLTextAreaElement).value).toContain('http://127.0.0.1:8787/api/external/v1/mcp');
    expect((instructions as HTMLTextAreaElement).value).not.toContain('curl --get');
    expect((instructions as HTMLTextAreaElement).value).not.toContain('回答经营数据问题');
    expect(JSON.parse((instructions as HTMLTextAreaElement).value).mcpServers.cogentia.headers['X-API-Key']).toBe('cog_sk_external_EXAMPLE_SECRET');
  });
  it.each(['integration-ai-analysis', 'integration-external-api'])('creates an MCP credential with minimal defaults and complete MCP configuration on %s', async (routeId) => {
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const postBodies: Record<string, unknown>[] = [];
    const before = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        postBodies.push(body);
        return jsonResponse({ ...body, id: 'MCP-NEW', secret: 'cog_sk_MCP_TEST_ONLY', keyPrefix: 'cog_sk_test', status: 'active', createdByName: '管理员', createdAt: '2026-09-06T00:00:00Z', expiresAt: '2027-09-06T00:00:00Z', connectionStatus: 'unverified' }, 201);
      }
      return before(input, init);
    }) as typeof fetch;
    render(<ApiKeysPage route={routeDefinitions.find((item) => item.id === routeId)!} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '新建接入凭证' })).toBeEnabled());
    expect(screen.getByLabelText('MCP 地址')).toHaveValue('http://127.0.0.1:8787/api/external/v1/mcp');
    expect(screen.queryByRole('button', { name: 'HTTP API 系统接入' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '新建接入凭证' }));
    expect(screen.getByRole('checkbox', { name: /^销售汇总 / })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^库存与货值 / })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^货品销售 / })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^货品档案 / })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '创建并复制配置' }));
    expect(await screen.findByLabelText('API 密钥')).toHaveValue('cog_sk_MCP_TEST_ONLY');
    expect(postBodies).toEqual([expect.objectContaining({ purpose: routeId === 'integration-ai-analysis' ? 'internal_ai' : 'external_api', scopes: ['sales.metrics.read', 'inventory.read'] })]);
    const instructions = screen.getByLabelText('MCP JSON 配置') as HTMLTextAreaElement;
    expect(instructions.value).toContain('/api/external/v1/mcp');
    expect(JSON.parse(instructions.value).mcpServers.cogentia.headers['X-API-Key']).toBe('cog_sk_MCP_TEST_ONLY');
    fireEvent.click(within(screen.getByRole('dialog', { name: '接入凭证已创建' })).getByRole('button', { name: '复制完整配置（含密钥）' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(instructions.value));
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    expect(await screen.findByText('待验证')).toBeInTheDocument();
  });

  it('shows MCP instructions without writes and preserves historical HTTP audit records', async () => {
    setRuntimeUser({ id: 'U-VIEW', roleId: 'marketing_manager', name: '查看员', label: '市场经理', permissions: ['api.view'], source: 'real' });
    const before = globalThis.fetch;
    const mutations: string[] = [];
    globalThis.fetch = (async (input, init) => {
      if (init?.method && init.method !== 'GET') mutations.push(init.method);
      if (String(input).includes('/integration/api-access-logs')) return jsonResponse([
        { id: 'LOG-MCP', at: '2026-09-06T00:00:00Z', keyName: 'MCP 示例', keyPrefix: 'prefix', method: 'POST', path: '/api/external/v1/mcp', requestQuery: { mcpMethod: 'tools/call', mcpTool: 'cogentia_get_outbound_summary' }, statusCode: 403 },
        { id: 'LOG-HTTP', at: '2026-09-06T00:00:00Z', keyName: 'HTTP 示例', keyPrefix: 'prefix', method: 'GET', path: '/api/external/v1/capabilities', requestQuery: {}, statusCode: 200 }
      ]);
      return before(input, init);
    }) as typeof fetch;
    render(<ApiKeysPage route={routeDefinitions.find((item) => item.id === 'integration-external-api')!} />);
    const tool = await screen.findByText('cogentia_get_outbound_summary');
    expect(tool.closest('tr')).toHaveTextContent('MCP');
    expect(tool.closest('tr')).toHaveTextContent('失败');
    expect(screen.getByText('GET /api/external/v1/capabilities').closest('tr')).toHaveTextContent('HTTP API');
    expect(screen.queryByRole('button', { name: 'HTTP API 系统接入' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('MCP 地址')).toHaveValue('http://127.0.0.1:8787/api/external/v1/mcp');
    fireEvent.click(screen.getByRole('button', { name: '复制接入配置' }));
    expect((screen.getByLabelText('MCP JSON 配置') as HTMLTextAreaElement).value).toContain('<API_KEY>');
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '新建接入凭证' })).toBeDisabled();
    expect(mutations).toEqual([]);
  });

  it('copies an existing secret only while the configuration dialog is open', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    setRuntimeUser({ id: 'U-VIEW', roleId: 'marketing_manager', name: '查看员', label: '市场经理', permissions: ['api.view'], source: 'real' });
    render(<ApiKeysPage route={routeDefinitions.find((item) => item.id === 'integration-external-api')!} />);
    fireEvent.click(screen.getByRole('button', { name: '复制接入配置' }));
    fireEvent.change(screen.getByLabelText('已有密钥'), { target: { value: 'cog_sk_existing_LOCAL_ONLY' } });
    fireEvent.click(screen.getByRole('button', { name: '复制完整配置（含密钥）' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(JSON.parse(writeText.mock.calls[0][0]).mcpServers.cogentia.headers['X-API-Key']).toBe('cog_sk_existing_LOCAL_ONLY');
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('button', { name: '复制接入配置' }));
    expect(screen.getByLabelText('已有密钥')).toHaveValue('');
    expect((screen.getByLabelText('MCP JSON 配置') as HTMLTextAreaElement).value).not.toContain('cog_sk_existing_LOCAL_ONLY');
    fireEvent.click(screen.getByRole('button', { name: '复制配置模板' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(JSON.parse(writeText.mock.calls[1][0]).mcpServers.cogentia.headers['X-API-Key']).toBe('<API_KEY>');
  });

  it('keeps the configuration selectable when clipboard access is denied', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    setRuntimeUser({ id: 'U-VIEW', roleId: 'marketing_manager', name: '查看员', label: '市场经理', permissions: ['api.view'], source: 'real' });
    render(<ApiKeysPage route={routeDefinitions.find((item) => item.id === 'integration-external-api')!} />);
    fireEvent.click(screen.getByRole('button', { name: '复制接入配置' }));
    fireEvent.click(screen.getByRole('button', { name: '复制配置模板' }));
    await expectFloatingNotification('浏览器未允许复制');
    expect(screen.getByLabelText('MCP JSON 配置')).toHaveAttribute('readonly');
  });

  it('retains the created key and a retry button if automatic copy is blocked', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    const before = globalThis.fetch;
    let creations = 0;
    globalThis.fetch = (async (input, init) => {
      if (init?.method === 'POST') {
        creations += 1;
        return jsonResponse({ ...JSON.parse(String(init.body)), id: 'COPY-RETRY', secret: 'cog_sk_retry_LOCAL_ONLY', keyPrefix: 'cog_sk_retry', status: 'active', createdByName: '管理员', createdAt: '2026-09-20T00:00:00Z', expiresAt: '2027-09-20T00:00:00Z' }, 201);
      }
      return before(input, init);
    }) as typeof fetch;
    render(<ApiKeysPage route={routeDefinitions.find((item) => item.id === 'integration-external-api')!} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '新建接入凭证' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '新建接入凭证' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByLabelText('已选数据范围')).toHaveTextContent('销售与库存');
    fireEvent.click(screen.getByRole('button', { name: '创建并复制配置' }));
    await expectFloatingNotification('凭证已创建；浏览器未允许自动复制');
    expect(screen.getByLabelText('API 密钥')).toHaveValue('cog_sk_retry_LOCAL_ONLY');
    writeText.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: '复制完整配置（含密钥）' }));
    await expectFloatingNotification('完整 MCP 配置已复制，包含密钥。');
    expect(creations).toBe(1);
  });

  it.each([true, false])('reserves clipboard activation before requesting a key and settles it on success=%s', async (success) => {
    const events: string[] = [];
    let settled = false;
    class PendingClipboardItem {
      constructor(readonly data: Record<string, Promise<Blob>>) {}
    }
    vi.stubGlobal('ClipboardItem', PendingClipboardItem);
    const write = vi.fn((items: PendingClipboardItem[]) => {
      events.push('clipboard');
      return items[0].data['text/plain'].then(() => { settled = true; }, () => { settled = true; throw new Error('cancelled'); });
    });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } });
    setRuntimeUser({ id: 'U-ADMIN', roleId: 'system_admin', name: '管理员', label: '系统管理员', permissions: ['api.view'], source: 'real' });
    const before = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      if (init?.method === 'POST') {
        events.push('create');
        if (!success) return new Response(JSON.stringify({ error: { code: 'KEY_LIMIT', message: '创建失败' } }), { status: 422, headers: { 'Content-Type': 'application/json' } });
        return jsonResponse({ ...JSON.parse(String(init.body)), id: 'ACTIVATION', secret: 'cog_sk_activation_LOCAL_ONLY', keyPrefix: 'cog_sk_activation', status: 'active', createdByName: '管理员', createdAt: '2026-09-20T00:00:00Z', expiresAt: '2027-09-20T00:00:00Z' }, 201);
      }
      return before(input, init);
    }) as typeof fetch;
    render(<ApiKeysPage route={routeDefinitions.find((item) => item.id === 'integration-external-api')!} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '新建接入凭证' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '新建接入凭证' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '创建并复制配置' }));
    await waitFor(() => expect(settled).toBe(true));
    expect(events).toEqual(['clipboard', 'create']);
    if (success) {
      await expectFloatingNotification('凭证已创建，完整 MCP 配置已复制，包含密钥。');
    } else {
      expect(screen.queryByRole('dialog', { name: '接入凭证已创建' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '创建并复制配置' })).toBeEnabled();
    }
  });

});
