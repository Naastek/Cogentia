import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getNotifications, resetNotificationsForTests } from '../../design-system';
import { setRuntimePermissions } from '../../lib/permission';
import type { RouteDefinition } from '../../app/routes';
import { PlatformConnectorsPage } from './PlatformConnectorsPage';

const route: RouteDefinition = {
  id: 'integration-connectors',
  path: '/integration/connectors',
  title: '平台连接中心',
  centerId: 'integration',
  pageId: 'integration-connectors',
  type: 'settings',
  permission: 'integration.view',
  releaseStatus: 'released'
};

function setupProfile({
  title,
  portalName,
  recommendedAuthMode,
  warning,
  documentUrl
}: {
  title: string;
  portalName: string;
  recommendedAuthMode: 'official_oauth' | 'self_developed';
  warning: string;
  documentUrl: string;
}) {
  const credentialFields = [
    { key: 'appKey', label: 'App Key', secret: false, required: true, placeholder: '请输入 App Key', help: '平台应用标识。' },
    { key: 'appSecret', label: 'App Secret', secret: true, required: true, placeholder: '请输入 App Secret', help: '仅加密保存。' }
  ];
  const permissionGroups = [
    { key: 'trade', label: '订单与交易', requirement: 'required' as const, note: '只读订单数据。' }
  ];
  return {
    profileVersion: 2,
    credentialSchemaVersion: `${portalName}-v2`,
    recommendedAuthMode,
    portalName,
    applicationPath: {
      title,
      summary: warning,
      location: `${portalName} → 应用管理`,
      eligibility: [
        { label: '确认应用类型', detail: '先确认商家自研或逐店授权等官方路径。', requirement: 'required' as const }
      ],
      alternateRoutes: []
    },
    authorization: {
      model: `${title} + 分数据域验权`,
      perShop: true,
      tokenHandling: '令牌由 Cogentia 服务端回调交换，不允许手工粘贴。',
      warning
    },
    credentialFields,
    permissionGroups,
    securityRequirements: [
      { label: '最小权限', detail: '只申请分析所需读取权限。', requirement: 'required' as const }
    ],
    dataDomains: [
      {
        key: 'orders',
        label: '订单与交易',
        requirement: 'required' as const,
        availability: 'documented' as const,
        delivery: 'API 轮询 + 事件',
        scope: '订单和状态',
        history: '以首次探测的实际最早日期为准。',
        analytics: '销售与异常监控。',
        sensitive: true
      },
      {
        key: 'customer_service',
        label: '客服会话',
        requirement: 'optional' as const,
        availability: 'unverified' as const,
        delivery: '尚未确认',
        scope: '普通聊天记录',
        history: '官方文档未确认。',
        analytics: '未验权前关闭。',
        sensitive: true
      }
    ],
    officialDocuments: [
      { title: `${portalName}官方说明`, url: documentUrl, note: '平台维护的配置入口。' }
    ],
    steps: [
      {
        key: 'eligibility_confirmed' as const,
        label: '确认接入资格与应用类型',
        description: '先确认官方路径。',
        completionMode: 'manual' as const,
        location: `${portalName} → 应用类型`,
        validation: '应用类型匹配。',
        documentUrl,
        blocker: null
      },
      {
        key: 'application_created' as const,
        label: '创建并通过平台应用审核',
        description: '在平台后台创建应用。',
        completionMode: 'manual' as const,
        location: `${portalName} → 应用管理`,
        validation: '应用审核通过。',
        documentUrl,
        blocker: null
      },
      {
        key: 'credentials_saved' as const,
        label: '保存应用身份凭证',
        description: '安全保存应用标识和密钥。',
        completionMode: 'system' as const,
        location: 'Cogentia → 凭证设置',
        validation: '当前格式已加密保存。',
        documentUrl,
        blocker: null
      },
      {
        key: 'permissions_requested' as const,
        label: '申请只读数据权限',
        description: '申请订单读取权限。',
        completionMode: 'manual' as const,
        location: `${portalName} → 权限管理`,
        validation: '控制台显示已申请。',
        documentUrl,
        blocker: null
      },
      {
        key: 'callback_configured' as const,
        label: '配置实时事件与安全校验',
        description: '由适配器验证回调。',
        completionMode: 'adapter' as const,
        location: `${portalName} → 回调配置`,
        validation: '验签测试通过。',
        documentUrl,
        blocker: 'Cogentia 当前尚未上线真实适配器。'
      },
      {
        key: 'shop_authorized' as const,
        label: '授权并验证店铺',
        description: '由店铺管理员授权。',
        completionMode: 'adapter' as const,
        location: 'Cogentia 授权入口',
        validation: '店铺身份可验证。',
        documentUrl,
        blocker: 'Cogentia 当前尚未上线真实适配器。'
      },
      {
        key: 'data_validated' as const,
        label: '逐数据域验读与历史回补',
        description: '逐域读取样本。',
        completionMode: 'adapter' as const,
        location: 'Cogentia 服务端',
        validation: '样本与历史边界明确。',
        documentUrl: null,
        blocker: 'Cogentia 当前尚未上线真实适配器。'
      },
      {
        key: 'sync_enabled' as const,
        label: '启用自动分析与监控',
        description: '验收后启用。',
        completionMode: 'adapter' as const,
        location: 'Cogentia 数据质量验收',
        validation: '连续同步与对账通过。',
        documentUrl: null,
        blocker: 'Cogentia 当前尚未上线真实适配器。'
      }
    ]
  };
}

const taobaoSetupProfile = setupProfile({
  title: '开放平台应用 + 逐店授权',
  portalName: '淘宝开放平台',
  recommendedAuthMode: 'official_oauth',
  warning: 'App Key 与 App Secret 不足以读取全部店铺和全部数据。',
  documentUrl: 'https://developer.alibaba.com/docs/doc.htm?articleId=118848&docType=1'
});

const weixinSetupProfile = setupProfile({
  title: '商家自研（仅本企业小店）',
  portalName: '微信小店开放接口',
  recommendedAuthMode: 'self_developed',
  warning: '商家自研与 ISV 不能混用。',
  documentUrl: 'https://developers.weixin.qq.com/doc/store/shop/dev_before/guide.html'
});

const platforms = [
  {
    code: 'taobao',
    label: '淘宝',
    connectionCount: 1,
    shopCount: 2,
    status: 'active',
    health: 'healthy',
    lastSuccessfulSyncAt: '2026-07-25T08:45:12.000Z',
    capabilities: { orders: 'supported', products: 'supported', sku: 'supported', refunds: 'supported', customerService: 'conditional' },
    customerServiceNote: '千牛客服需要单独申请权限。',
    setupProfile: taobaoSetupProfile
  },
  {
    code: 'weixin_shop',
    label: '微信小店',
    connectionCount: 0,
    shopCount: 0,
    status: 'unconfigured',
    health: 'not_started',
    lastSuccessfulSyncAt: null,
    capabilities: { orders: 'supported', products: 'supported', sku: 'supported', refunds: 'supported', customerService: 'unverified' },
    customerServiceNote: '普通客服会话未确认。',
    setupProfile: weixinSetupProfile
  }
];

function jsonResponse(data: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify({ data, meta: { total: Array.isArray(data) ? data.length : undefined } }), {
    status,
    headers: { 'Content-Type': 'application/json' }
  }));
}

describe('PlatformConnectorsPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setRuntimePermissions(['integration.view', 'integration.manage', 'integration.credentials.manage']);
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/integration/platforms')) return jsonResponse(platforms);
      if (url.includes('/authorization') && !url.endsWith('/authorization/steps')) {
        return jsonResponse({
          connector: { id: 'CONN-1', platform: 'taobao', displayName: '阿里官方应用', authMode: 'official_oauth', status: 'draft' },
          platform: { code: 'taobao', label: '淘宝', portalName: '淘宝开放平台' },
          setupProfile: taobaoSetupProfile,
          credentialFields: taobaoSetupProfile.credentialFields,
          permissionGroups: taobaoSetupProfile.permissionGroups,
          credential: {
            configured: false,
            legacyConfigured: false,
            maskedValue: null,
            updatedAt: null,
            schemaVersion: taobaoSetupProfile.credentialSchemaVersion
          },
          steps: taobaoSetupProfile.steps.map((step) => ({
            ...step,
            status: 'pending',
            actionUrl: 'https://open.taobao.com/',
            actionLabel: '打开开放平台',
            loginRequired: true,
            checklist: step.key === 'eligibility_confirmed'
              ? [{ id: 'eligibility-confirmed', label: '已确认店铺主体和应用类型', required: true }]
              : []
          })),
          setupDraft: {
            version: 1,
            currentStep: 'eligibility_confirmed',
            checkedItemIds: [],
            stepStatuses: { eligibility_confirmed: 'in_progress' },
            revision: 3,
            lastSavedAt: '2026-07-25T10:00:00.000Z'
          }
        });
      }
      if (url.endsWith('/credentials') && init?.method === 'POST') {
        return jsonResponse({ configured: true, maskedValue: '••••••••', updatedAt: '2026-07-25T10:00:00.000Z', keyVersion: 'v1' });
      }
      if (url.endsWith('/authorization/steps') && init?.method === 'POST') {
        return jsonResponse({ steps: [{ key: 'application_created', status: 'completed', completionMode: 'manual' }] });
      }
      if (url.endsWith('/setup-draft') && init?.method === 'POST') {
        const draft = JSON.parse(String(init.body));
        return jsonResponse({
          connector: { id: 'CONN-1', platform: 'taobao', displayName: '阿里官方应用', authMode: 'official_oauth', status: 'draft' },
          platform: { code: 'taobao', label: '淘宝', portalName: '淘宝开放平台' },
          setupProfile: taobaoSetupProfile,
          credentialFields: taobaoSetupProfile.credentialFields,
          permissionGroups: taobaoSetupProfile.permissionGroups,
          credential: { configured: false, legacyConfigured: false, maskedValue: null, updatedAt: null, schemaVersion: taobaoSetupProfile.credentialSchemaVersion },
          steps: taobaoSetupProfile.steps.map((step) => ({
            ...step,
            status: 'pending',
            actionUrl: 'https://open.taobao.com/',
            actionLabel: '打开开放平台',
            loginRequired: true,
            checklist: step.key === 'eligibility_confirmed'
              ? [{ id: 'eligibility-confirmed', label: '已确认店铺主体和应用类型', required: true }]
              : []
          })),
          setupDraft: { ...draft, version: 1, revision: draft.revision + 1, lastSavedAt: '2026-07-25T10:01:00.000Z' }
        });
      }
      if (url.endsWith('/integration/connectors') && init?.method === 'POST') {
        return jsonResponse({ id: 'CONN-2', platform: 'weixin_shop', displayName: '微信官方应用', authMode: 'self_developed', status: 'draft' }, 201);
      }
      if (url.endsWith('/integration/connectors')) {
        return jsonResponse([{ id: 'CONN-1', platform: 'taobao', displayName: '阿里官方应用', authMode: 'official_oauth', status: 'draft', health: 'not_started', shopCount: 0, authorizedAt: null, lastSuccessfulSyncAt: null, createdAt: '2026-07-25T08:00:00.000Z', updatedAt: '2026-07-25T08:00:00.000Z' }]);
      }
      return jsonResponse({}, 404);
    });
  });

  afterEach(() => {
    resetNotificationsForTests();
  });

  it('shows platform health and opens a connection draft flow for managers', async () => {
    render(<PlatformConnectorsPage integrationWrites route={route} />);

    expect(await screen.findByText('淘宝')).toBeInTheDocument();
    expect(screen.getByText('微信小店')).toBeInTheDocument();
    expect(screen.getAllByText('官方未确认').length).toBeGreaterThan(0);
    expect(screen.getByText('千牛客服需要单独申请权限。')).toBeInTheDocument();
    const setup = screen.getByRole('region', { name: '平台接入步骤' });
    expect(within(setup).getAllByRole('listitem')).toHaveLength(5);
    expect(within(setup).getByText('创建应用并保存凭证')).toBeInTheDocument();
    expect(within(setup).getByText('验读、回补与监控')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '连接新平台' }));
    expect(screen.getByRole('dialog', { name: '新建平台连接' })).toBeInTheDocument();
    expect(screen.getByLabelText('连接名称')).toBeInTheDocument();
    expect(screen.getAllByText('App Key 与 App Secret 不足以读取全部店铺和全部数据。').length).toBeGreaterThan(0);
  });

  it('keeps write actions visible but explains why they are unavailable to integration viewers', async () => {
    setRuntimePermissions(['integration.view']);
    render(<PlatformConnectorsPage integrationWrites route={route} />);

    await screen.findByText('淘宝');
    expect(screen.getByRole('button', { name: '连接新平台' })).toBeDisabled();
    expect(screen.getByText(/当前账号只有查看权限/)).toBeInTheDocument();
    const taobaoRow = screen.getByText('淘宝').closest('tr');
    fireEvent.click(within(taobaoRow!).getByRole('button', { name: '查看淘宝配置' }));
    expect(screen.getByRole('button', { name: '查看配置' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '凭证设置' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '查看配置' }));

    const dialog = await screen.findByRole('dialog', { name: '淘宝配置工作台' });
    expect(within(dialog).getByRole('combobox', { name: '当前进度' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: '下一步' }));
    expect(within(dialog).getByRole('heading', { name: '创建并通过平台应用审核' })).toBeInTheDocument();
    expect(vi.mocked(globalThis.fetch).mock.calls.some(([input, init]) =>
      String(input).endsWith('/setup-draft') && init?.method === 'POST'
    )).toBe(false);
  });

  it('creates a draft without sending secret fields', async () => {
    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    fireEvent.click(screen.getByRole('button', { name: '连接新平台' }));

    fireEvent.click(screen.getByRole('combobox', { name: '平台' }));
    fireEvent.click(screen.getByRole('option', { name: '微信小店' }));
    fireEvent.change(screen.getByLabelText('连接名称'), { target: { value: '微信官方应用' } });
    fireEvent.click(screen.getByRole('button', { name: '保存草稿并开始配置' }));

    await waitFor(() => {
      const postCall = vi.mocked(globalThis.fetch).mock.calls.find(([, init]) => init?.method === 'POST');
      expect(postCall).toBeDefined();
      const body = JSON.parse(String(postCall?.[1]?.body)) as Record<string, unknown>;
      expect(body).toEqual({
        platform: 'weixin_shop',
        displayName: '微信官方应用',
        authMode: 'self_developed'
      });
    });
    expect(await screen.findByRole('dialog', { name: '淘宝配置工作台' })).toBeInTheDocument();
    expect(getNotifications()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        message: '连接草稿已保存，已打开可继续的配置工作台。',
        tone: 'success'
      })
    ]));
  });

  it('autosaves checklist progress to the dedicated draft endpoint and resumes the server-selected step', async () => {
    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(screen.getByRole('button', { name: '继续配置' }));

    const dialog = await screen.findByRole('dialog', { name: '淘宝配置工作台' });
    expect(within(dialog).getByText(/已自动保存/)).toBeInTheDocument();
    expect(within(dialog).getByText(/已自动保存/).closest('.ds-feedback-notice')).toBeNull();
    expect(within(dialog).getAllByText('确认接入资格与应用类型')).toHaveLength(2);
    expect(screen.getByLabelText('已确认店铺主体和应用类型（必需）')).not.toBeChecked();
    fireEvent.click(screen.getByLabelText('已确认店铺主体和应用类型（必需）'));

    await waitFor(() => {
      const call = vi.mocked(globalThis.fetch).mock.calls.find(([input, init]) =>
        String(input).endsWith('/setup-draft') && init?.method === 'POST'
      );
      expect(call).toBeDefined();
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        currentStep: 'eligibility_confirmed',
        checkedItemIds: ['eligibility-confirmed'],
        stepStatuses: { eligibility_confirmed: 'in_progress' },
        revision: 3
      });
    });
    await waitFor(() => expect(getNotifications()).toEqual(expect.arrayContaining([
      expect.objectContaining({ message: '配置草稿已自动保存。', tone: 'success' })
    ])));
  });

  it('flushes the latest queued draft before closing and opening another connector', async () => {
    let resolveDelayedSave!: (response: Response) => void;
    const delayedSave = new Promise<Response>((resolve) => {
      resolveDelayedSave = resolve;
    });
    const setupSaveBodies: Array<Record<string, unknown>> = [];
    const connectors = [
      { id: 'CONN-A', platform: 'taobao', displayName: '连接 A', authMode: 'official_oauth', status: 'draft', health: 'not_started', shopCount: 0, authorizedAt: null, lastSuccessfulSyncAt: null, createdAt: '2026-07-25T08:00:00.000Z', updatedAt: '2026-07-25T08:00:00.000Z' },
      { id: 'CONN-B', platform: 'taobao', displayName: '连接 B', authMode: 'official_oauth', status: 'draft', health: 'not_started', shopCount: 0, authorizedAt: null, lastSuccessfulSyncAt: null, createdAt: '2026-07-25T08:01:00.000Z', updatedAt: '2026-07-25T08:01:00.000Z' }
    ];
    const authorizationFor = (connector: typeof connectors[number], revision: number) => ({
      connector,
      platform: { code: 'taobao', label: '淘宝', portalName: '淘宝开放平台' },
      setupProfile: taobaoSetupProfile,
      credentialFields: taobaoSetupProfile.credentialFields,
      permissionGroups: taobaoSetupProfile.permissionGroups,
      credential: { configured: false, legacyConfigured: false, maskedValue: null, updatedAt: null, schemaVersion: taobaoSetupProfile.credentialSchemaVersion },
      steps: taobaoSetupProfile.steps.map((step) => ({
        ...step,
        status: 'pending',
        actionUrl: 'https://open.taobao.com/',
        actionLabel: '打开开放平台',
        loginRequired: true,
        checklist: step.key === 'eligibility_confirmed'
          ? [{ id: 'eligibility-confirmed', label: '已确认店铺主体和应用类型', required: true }]
          : []
      })),
      setupDraft: {
        version: 1,
        currentStep: 'eligibility_confirmed',
        checkedItemIds: [],
        stepStatuses: { eligibility_confirmed: 'in_progress' },
        revision,
        lastSavedAt: '2026-07-25T10:00:00.000Z'
      }
    });

    vi.mocked(globalThis.fetch).mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/integration/platforms')) return jsonResponse(platforms);
      if (url.endsWith('/integration/connectors')) return jsonResponse(connectors);
      if (url.includes('/CONN-A/setup-draft') && init?.method === 'POST') {
        const draft = JSON.parse(String(init.body)) as Record<string, unknown>;
        setupSaveBodies.push(draft);
        if (setupSaveBodies.length === 1) return delayedSave;
        return jsonResponse({
          ...authorizationFor(connectors[0], Number(draft.revision) + 1),
          setupDraft: {
            ...draft,
            version: 1,
            revision: Number(draft.revision) + 1,
            lastSavedAt: '2026-07-25T10:02:00.000Z'
          }
        });
      }
      if (url.includes('/CONN-A/authorization')) return jsonResponse(authorizationFor(connectors[0], 1));
      if (url.includes('/CONN-B/authorization')) return jsonResponse(authorizationFor(connectors[1], 9));
      return jsonResponse({}, 404);
    });

    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(within(screen.getByText('连接 A').closest('.platform-connectors__connector-row')!).getByRole('button', { name: '继续配置' }));

    const dialogA = await screen.findByRole('dialog', { name: '淘宝配置工作台' });
    fireEvent.click(within(dialogA).getByLabelText('已确认店铺主体和应用类型（必需）'));
    await waitFor(() => {
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([input]) => String(input).includes('/CONN-A/setup-draft'))).toBe(true);
    });
    fireEvent.click(within(dialogA).getByRole('button', { name: '下一步' }));
    fireEvent.click(within(dialogA).getAllByRole('button', { name: '关闭' })[0]);
    expect(within(dialogA).getByText('正在保存最后修改，完成后将自动关闭…')).toBeInTheDocument();

    const delayedResponse = await jsonResponse({
      ...authorizationFor(connectors[0], 2),
      setupDraft: {
        ...authorizationFor(connectors[0], 2).setupDraft,
        checkedItemIds: ['eligibility-confirmed']
      }
    });
    await act(async () => {
      resolveDelayedSave(delayedResponse);
    });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '淘宝配置工作台' })).not.toBeInTheDocument();
      expect(setupSaveBodies).toHaveLength(2);
    });
    expect(setupSaveBodies[1]).toMatchObject({
      currentStep: 'application_created',
      checkedItemIds: ['eligibility-confirmed'],
      revision: 2
    });

    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(within(screen.getByText('连接 B').closest('.platform-connectors__connector-row')!).getByRole('button', { name: '继续配置' }));
    expect(await screen.findByText(/连接 B/)).toBeInTheDocument();
    expect(screen.queryByText(/连接 A/)).not.toBeInTheDocument();
  });

  it('preserves newer credential state when an earlier setup autosave resolves later', async () => {
    let resolveDelayedSave!: (response: Response) => void;
    const delayedSave = new Promise<Response>((resolve) => {
      resolveDelayedSave = resolve;
    });
    let credentialsConfigured = false;
    const connector = {
      id: 'CONN-RACE',
      platform: 'taobao',
      displayName: '凭证并发连接',
      authMode: 'official_oauth',
      status: 'draft',
      health: 'not_started',
      shopCount: 0,
      authorizedAt: null,
      lastSuccessfulSyncAt: null,
      createdAt: '2026-07-25T08:00:00.000Z',
      updatedAt: '2026-07-25T08:00:00.000Z'
    };
    const authorizationFor = (configured: boolean, checkedItemIds: string[] = [], revision = 1) => ({
      connector,
      platform: { code: 'taobao', label: '淘宝', portalName: '淘宝开放平台' },
      setupProfile: taobaoSetupProfile,
      credentialFields: taobaoSetupProfile.credentialFields,
      permissionGroups: taobaoSetupProfile.permissionGroups,
      credential: {
        configured,
        legacyConfigured: false,
        maskedValue: configured ? '••••••••' : null,
        updatedAt: configured ? '2026-07-25T10:02:00.000Z' : null,
        schemaVersion: taobaoSetupProfile.credentialSchemaVersion
      },
      steps: taobaoSetupProfile.steps.map((step) => ({
        ...step,
        status: step.key === 'credentials_saved' && configured ? 'completed' : 'pending',
        actionUrl: 'https://open.taobao.com/',
        actionLabel: '打开开放平台',
        loginRequired: true,
        checklist: step.key === 'eligibility_confirmed'
          ? [{ id: 'eligibility-confirmed', label: '已确认店铺主体和应用类型', required: true }]
          : []
      })),
      setupDraft: {
        version: 1,
        currentStep: 'eligibility_confirmed',
        checkedItemIds,
        stepStatuses: { eligibility_confirmed: 'in_progress' },
        revision,
        lastSavedAt: '2026-07-25T10:00:00.000Z'
      }
    });

    vi.mocked(globalThis.fetch).mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/integration/platforms')) return jsonResponse(platforms);
      if (url.endsWith('/integration/connectors')) return jsonResponse([connector]);
      if (url.includes('/CONN-RACE/setup-draft') && init?.method === 'POST') return delayedSave;
      if (url.endsWith('/credentials') && init?.method === 'POST') {
        credentialsConfigured = true;
        return jsonResponse({ configured: true, maskedValue: '••••••••', updatedAt: '2026-07-25T10:02:00.000Z', keyVersion: 'v1' });
      }
      if (url.includes('/CONN-RACE/authorization')) return jsonResponse(authorizationFor(credentialsConfigured));
      return jsonResponse({}, 404);
    });

    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(within(screen.getByText('凭证并发连接').closest('.platform-connectors__connector-row')!).getByRole('button', { name: '继续配置' }));

    const dialog = await screen.findByRole('dialog', { name: '淘宝配置工作台' });
    fireEvent.click(within(dialog).getByLabelText('已确认店铺主体和应用类型（必需）'));
    await waitFor(() => {
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([input]) => String(input).includes('/CONN-RACE/setup-draft'))).toBe(true);
    });

    fireEvent.click(within(dialog).getByRole('tab', { name: '凭证设置' }));
    fireEvent.change(screen.getByLabelText('App Key'), { target: { value: 'taobao-app-key' } });
    fireEvent.change(screen.getByLabelText('App Secret'), { target: { value: 'taobao-secret-value' } });
    fireEvent.click(screen.getByRole('button', { name: '安全保存凭证' }));
    expect(await screen.findByText(/已配置 ••••••••/)).toBeInTheDocument();

    const delayedResponse = await jsonResponse(authorizationFor(false, ['eligibility-confirmed'], 2));
    await act(async () => {
      resolveDelayedSave(delayedResponse);
    });

    expect(screen.getByText(/已配置 ••••••••/)).toBeInTheDocument();
    expect(vi.mocked(globalThis.fetch).mock.calls.filter(([input]) => String(input).includes('/CONN-RACE/setup-draft'))).toHaveLength(1);
  });

  it('dismisses a pending credential-save notification when the user switches connectors', async () => {
    let resolveCredentialSave!: (response: Response) => void;
    const delayedCredentialSave = new Promise<Response>((resolve) => {
      resolveCredentialSave = resolve;
    });
    const connectors = [
      { id: 'CONN-A', platform: 'taobao', displayName: '连接 A', authMode: 'official_oauth', status: 'draft', health: 'not_started', shopCount: 0, authorizedAt: null, lastSuccessfulSyncAt: null, createdAt: '2026-07-25T08:00:00.000Z', updatedAt: '2026-07-25T08:00:00.000Z' },
      { id: 'CONN-B', platform: 'taobao', displayName: '连接 B', authMode: 'official_oauth', status: 'draft', health: 'not_started', shopCount: 0, authorizedAt: null, lastSuccessfulSyncAt: null, createdAt: '2026-07-25T08:01:00.000Z', updatedAt: '2026-07-25T08:01:00.000Z' }
    ];
    const authorizationFor = (connector: typeof connectors[number]) => ({
      connector,
      platform: { code: 'taobao', label: '淘宝', portalName: '淘宝开放平台' },
      setupProfile: taobaoSetupProfile,
      credentialFields: taobaoSetupProfile.credentialFields,
      permissionGroups: taobaoSetupProfile.permissionGroups,
      credential: { configured: false, legacyConfigured: false, maskedValue: null, updatedAt: null, schemaVersion: taobaoSetupProfile.credentialSchemaVersion },
      steps: taobaoSetupProfile.steps.map((step) => ({
        ...step,
        status: 'pending',
        actionUrl: 'https://open.taobao.com/',
        actionLabel: '打开开放平台',
        loginRequired: true,
        checklist: step.key === 'eligibility_confirmed'
          ? [{ id: 'eligibility-confirmed', label: '已确认店铺主体和应用类型', required: true }]
          : []
      })),
      setupDraft: {
        version: 1,
        currentStep: 'eligibility_confirmed',
        checkedItemIds: [],
        stepStatuses: { eligibility_confirmed: 'in_progress' },
        revision: 1,
        lastSavedAt: '2026-07-25T10:00:00.000Z'
      }
    });

    vi.mocked(globalThis.fetch).mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/integration/platforms')) return jsonResponse(platforms);
      if (url.endsWith('/integration/connectors')) return jsonResponse(connectors);
      if (url.includes('/CONN-A/credentials') && init?.method === 'POST') return delayedCredentialSave;
      if (url.includes('/CONN-A/authorization')) return jsonResponse(authorizationFor(connectors[0]));
      if (url.includes('/CONN-B/authorization')) return jsonResponse(authorizationFor(connectors[1]));
      return jsonResponse({}, 404);
    });

    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(within(screen.getByText('连接 A').closest('.platform-connectors__connector-row')!).getByRole('button', { name: '凭证设置' }));
    expect(await screen.findByRole('dialog', { name: '淘宝凭证设置' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('App Key'), { target: { value: 'taobao-app-key' } });
    fireEvent.change(screen.getByLabelText('App Secret'), { target: { value: 'taobao-secret-value' } });
    fireEvent.click(screen.getByRole('button', { name: '安全保存凭证' }));

    await waitFor(() => {
      expect(getNotifications().some((notice) => notice.open && notice.message === '正在加密保存平台应用凭证…')).toBe(true);
    });

    fireEvent.click(within(screen.getByRole('dialog', { name: '淘宝凭证设置' })).getAllByRole('button', { name: '关闭' }).at(-1)!);
    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(within(screen.getByText('连接 B').closest('.platform-connectors__connector-row')!).getByRole('button', { name: '凭证设置' }));

    await waitFor(() => {
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([input]) => String(input).includes('/CONN-B/authorization'))).toBe(true);
    });
    expect(getNotifications().some((notice) => notice.open && notice.message === '正在加密保存平台应用凭证…')).toBe(false);
    expect(screen.getByRole('button', { name: '安全保存凭证' })).toBeEnabled();

    const delayedResponse = await jsonResponse({ configured: true, maskedValue: '••••••••', updatedAt: '2026-07-25T10:02:00.000Z', keyVersion: 'v1' });
    await act(async () => {
      resolveCredentialSave(delayedResponse);
    });
    await waitFor(() => {
      expect(getNotifications().some((notice) => notice.open && notice.message === '平台应用凭证已加密保存，原值不会再次显示。')).toBe(false);
    });
  });

  it('keeps manual completion unavailable until all required checklist items are checked', async () => {
    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(screen.getByRole('button', { name: '继续配置' }));

    expect(await screen.findByRole('button', { name: '标记平台后台已完成' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('已确认店铺主体和应用类型（必需）'));
    await waitFor(() => expect(screen.getByRole('button', { name: '标记平台后台已完成' })).toBeEnabled());
  });

  it('guides administrators through manual authorization and submits secrets only to the credential endpoint', async () => {
    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    const taobaoRow = screen.getByText('淘宝').closest('tr');
    expect(taobaoRow).not.toBeNull();
    fireEvent.click(within(taobaoRow!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(screen.getByRole('button', { name: '继续配置' }));

    const authorizationDialog = await screen.findByRole('dialog', { name: '淘宝配置工作台' });
    expect(within(authorizationDialog).getByText('创建并通过平台应用审核')).toBeInTheDocument();
    fireEvent.click(within(authorizationDialog).getByRole('button', { name: /保存应用身份凭证/ }));
    fireEvent.click(screen.getByRole('button', { name: '配置应用凭证' }));
    expect(screen.getByRole('dialog', { name: '淘宝凭证设置' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('App Key'), { target: { value: 'taobao-app-key' } });
    fireEvent.change(screen.getByLabelText('App Secret'), { target: { value: 'taobao-secret-value' } });
    fireEvent.click(screen.getByRole('button', { name: '安全保存凭证' }));

    await waitFor(() => {
      const credentialCall = vi.mocked(globalThis.fetch).mock.calls.find(([input, init]) =>
        String(input).endsWith('/credentials') && init?.method === 'POST'
      );
      expect(credentialCall).toBeDefined();
      expect(JSON.parse(String(credentialCall?.[1]?.body))).toEqual({
        fields: { appKey: 'taobao-app-key', appSecret: 'taobao-secret-value' }
      });
    });
    await waitFor(() => {
      expect(screen.queryByDisplayValue('taobao-secret-value')).not.toBeInTheDocument();
    });
  });

  it('does not render credential fields for connection managers without the sensitive permission', async () => {
    setRuntimePermissions(['integration.view', 'integration.manage']);
    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    const taobaoRow = screen.getByText('淘宝').closest('tr');
    expect(taobaoRow).not.toBeNull();
    fireEvent.click(within(taobaoRow!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(screen.getByRole('button', { name: '继续配置' }));

    expect(await screen.findByText('需要“平台凭证管理”权限才能填写或替换密钥。')).toBeInTheDocument();
    expect(screen.queryByLabelText('App Secret')).not.toBeInTheDocument();
  });

  it('clears the previous authorization before a different connector fails to load', async () => {
    vi.mocked(globalThis.fetch).mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/integration/platforms')) return jsonResponse(platforms);
      if (url.endsWith('/integration/connectors')) {
        return jsonResponse([
          { id: 'CONN-A', platform: 'taobao', displayName: '连接 A', authMode: 'official_oauth', status: 'draft', health: 'not_started', shopCount: 0, authorizedAt: null, lastSuccessfulSyncAt: null, createdAt: '2026-07-25T08:00:00.000Z', updatedAt: '2026-07-25T08:00:00.000Z' },
          { id: 'CONN-B', platform: 'taobao', displayName: '连接 B', authMode: 'official_oauth', status: 'draft', health: 'not_started', shopCount: 0, authorizedAt: null, lastSuccessfulSyncAt: null, createdAt: '2026-07-25T08:01:00.000Z', updatedAt: '2026-07-25T08:01:00.000Z' }
        ]);
      }
      if (url.includes('/CONN-A/authorization')) {
        return jsonResponse({
          connector: { id: 'CONN-A', platform: 'taobao', displayName: '连接 A', authMode: 'official_oauth', status: 'draft' },
          platform: { code: 'taobao', label: '淘宝', portalName: '淘宝开放平台' },
          credentialFields: [{ key: 'appSecret', label: 'App Secret', secret: true, placeholder: '请输入 App Secret' }],
          permissionGroups: [],
          credential: { configured: false, maskedValue: null, updatedAt: null },
          steps: []
        });
      }
      if (url.includes('/CONN-B/authorization')) {
        return Promise.resolve(new Response(JSON.stringify({
          error: { code: 'LOAD_FAILED', message: '连接 B 授权加载失败' }
        }), { status: 500, headers: { 'Content-Type': 'application/json' } }));
      }
      return jsonResponse({}, 404);
    });

    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(within(screen.getByText('连接 A').closest('.platform-connectors__connector-row')!).getByRole('button', { name: '凭证设置' }));
    expect(await screen.findByLabelText('App Secret')).toBeInTheDocument();
    const authorizationDialog = screen.getByRole('dialog', { name: '淘宝凭证设置' });
    fireEvent.click(within(authorizationDialog).getAllByRole('button', { name: '关闭' }).at(-1)!);

    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(within(screen.getByText('连接 B').closest('.platform-connectors__connector-row')!).getByRole('button', { name: '凭证设置' }));
    expect(await screen.findByText('授权配置加载失败，请稍后重试。')).toBeInTheDocument();
    expect(screen.queryByText('连接 B 授权加载失败')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('App Secret')).not.toBeInTheDocument();
    expect(screen.queryByText('连接 A')).not.toBeInTheDocument();
  });

  it('offers a standalone credential settings entry and explains disabled environment writes', async () => {
    const { rerender } = render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看淘宝配置' }));
    fireEvent.click(screen.getByRole('button', { name: '凭证设置' }));

    expect(await screen.findByRole('dialog', { name: '淘宝凭证设置' })).toBeInTheDocument();
    expect(screen.getByText('尚未配置；保存后可随时重新填写并替换。')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '配置引导' })).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole('dialog', { name: '淘宝凭证设置' })).getAllByRole('button', { name: '关闭' }).at(-1)!);
    rerender(<PlatformConnectorsPage integrationWrites={false} route={route} />);

    expect(screen.getByRole('button', { name: '连接新平台' })).toBeDisabled();
    expect(screen.getByText(/当前环境尚未开放平台连接写入/)).toBeInTheDocument();
  });
});
