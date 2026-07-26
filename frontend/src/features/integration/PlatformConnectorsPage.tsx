import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Circle, Clock3, KeyRound, Link2, LockKeyhole, RefreshCw, Settings2, ShieldAlert } from 'lucide-react';
import {
  AppShell,
  DataTable,
  DetailDrawer,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  Select,
  StatusBadge
} from '@ds';
import type { Column } from '@ds/components';
import type { RouteDefinition } from '../../app/routes';
import { appNavCenters } from '../../app/routes';
import {
  createIntegrationConnector,
  getConnectorAuthorization,
  listIntegrationConnectors,
  listIntegrationPlatforms,
  saveConnectorCredentials,
  updateConnectorAuthorizationStep,
  type AuthMode,
  type ConnectorAuthorizationDto,
  type CapabilityState,
  type ConnectorStatus,
  type IntegrationConnectorDto,
  type IntegrationPlatformDto,
  type PlatformCode
} from '../../api/services/integrationConnectors';
import { getRuntimePermissions, usePermission } from '../../lib/permission';
import './PlatformConnectorsPage.css';

type PlatformRow = IntegrationPlatformDto & Record<string, unknown> & {
  coverage: string;
  actions: string;
};

const authModeOptions = [
  { label: '官方 OAuth / 店铺授权', value: 'official_oauth' },
  { label: '商家自研应用', value: 'self_developed' }
];

const capabilityLabels: Array<{ key: keyof IntegrationPlatformDto['capabilities']; label: string }> = [
  { key: 'orders', label: '订单' },
  { key: 'products', label: '商品' },
  { key: 'sku', label: 'SKU' },
  { key: 'refunds', label: '退款' },
  { key: 'customerService', label: '客服' }
];

const setupSteps = [
  { title: '创建平台应用', description: '前往对应开放平台创建应用，取得应用标识和密钥。' },
  { title: '保存应用凭证', description: '在 Cogentia 加密凭证库中保存应用标识和密钥。' },
  { title: '申请数据权限', description: '回到平台后台申请订单、商品、退款及可用的客服权限。' },
  { title: '配置平台回调', description: '待平台适配器和回调地址开放后再配置，当前不可人工完成。' },
  { title: '授权店铺', description: '由店铺管理员完成授权，等待平台适配器验证结果。' }
] as const;

function statusLabel(status: ConnectorStatus) {
  if (status === 'active') return '已授权';
  if (status === 'authorizing') return '授权中';
  if (status === 'expiring') return '即将过期';
  if (status === 'reauth_required') return '需重新授权';
  if (status === 'degraded') return '同步异常';
  if (status === 'paused') return '已暂停';
  if (status === 'draft') return '待授权';
  return '未连接';
}

function statusTone(status: ConnectorStatus) {
  if (status === 'active') return 'success' as const;
  if (status === 'authorizing' || status === 'draft') return 'pending' as const;
  if (status === 'expiring' || status === 'degraded') return 'warning' as const;
  if (status === 'reauth_required') return 'danger' as const;
  return 'disabled' as const;
}

function capabilityLabel(state: CapabilityState) {
  if (state === 'supported') return '支持';
  if (state === 'conditional') return '条件支持';
  if (state === 'webhook_only') return '仅回调';
  if (state === 'file_fallback') return '文件补充';
  return '不可用';
}

function capabilityTone(state: CapabilityState) {
  if (state === 'supported') return 'supported';
  if (state === 'conditional') return 'conditional';
  if (state === 'webhook_only') return 'webhook';
  if (state === 'file_fallback') return 'fallback';
  return 'unavailable';
}

function formatSyncTime(value: string | null) {
  if (!value) return '—';
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(timestamp).replaceAll('/', '-');
}

function CapabilityCoverage({ platform }: { platform: IntegrationPlatformDto }) {
  return (
    <div className="platform-connectors__coverage">
      <div className="platform-connectors__capability-row">
        {capabilityLabels.map(({ key, label }) => {
          const state = platform.capabilities[key];
          return (
            <span className={`platform-connectors__capability platform-connectors__capability--${capabilityTone(state)}`} key={key}>
              <span>{label}</span>
              <strong>{capabilityLabel(state)}</strong>
            </span>
          );
        })}
      </div>
      <span className="platform-connectors__coverage-note">{platform.customerServiceNote}</span>
    </div>
  );
}

export function PlatformConnectorsPage({
  route,
  integrationWrites = false
}: {
  route: RouteDefinition;
  integrationWrites?: boolean;
}) {
  const canManage = usePermission('integration.manage');
  const canManageCredentials = usePermission('integration.credentials.manage');
  const [platforms, setPlatforms] = useState<IntegrationPlatformDto[]>([]);
  const [connectors, setConnectors] = useState<IntegrationConnectorDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<IntegrationPlatformDto | null>(null);
  const [platform, setPlatform] = useState<PlatformCode>('taobao');
  const [displayName, setDisplayName] = useState('');
  const [authMode, setAuthMode] = useState<AuthMode>('official_oauth');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [authorization, setAuthorization] = useState<ConnectorAuthorizationDto | null>(null);
  const [authorizationView, setAuthorizationView] = useState<'steps' | 'credentials' | null>(null);
  const [authorizationLoading, setAuthorizationLoading] = useState(false);
  const [authorizationError, setAuthorizationError] = useState<string | null>(null);
  const [authorizationMessage, setAuthorizationMessage] = useState<string | null>(null);
  const [credentialValues, setCredentialValues] = useState<Record<string, string>>({});
  const [authorizationSaving, setAuthorizationSaving] = useState(false);
  const authorizationRequestRef = useRef(0);
  const authorizationMutationRef = useRef(0);
  const activeAuthorizationConnectorRef = useRef<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [platformResponse, connectorResponse] = await Promise.all([
        listIntegrationPlatforms(),
        listIntegrationConnectors()
      ]);
      setPlatforms(platformResponse.data);
      setConnectors(connectorResponse.data);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '平台连接状态加载失败。');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const summary = useMemo(() => ({
    connected: platforms.filter((item) => item.connectionCount > 0).length,
    healthy: platforms.filter((item) => item.health === 'healthy').length,
    delayed: platforms.filter((item) => item.health === 'delayed').length,
    authorizationIssues: platforms.filter((item) => item.status === 'reauth_required').length,
    failed: platforms.filter((item) => item.health === 'failed').length,
    shops: platforms.reduce((sum, item) => sum + item.shopCount, 0)
  }), [platforms]);
  const platformOptions = useMemo(
    () => platforms.map((item) => ({ label: item.label, value: item.code })),
    [platforms]
  );

  const alerts = platforms.filter((item) =>
    item.status === 'expiring' || item.status === 'reauth_required' || item.health === 'failed'
  );

  function openCreate() {
    setPlatform('taobao');
    setDisplayName('');
    setAuthMode('official_oauth');
    setFormError(null);
    setCreateOpen(true);
  }

  async function saveDraft() {
    if (displayName.trim().length < 2) {
      setFormError('连接名称至少需要 2 个字符。');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await createIntegrationConnector({
        platform,
        displayName: displayName.trim(),
        authMode
      });
      setCreateOpen(false);
      setMessage('连接草稿已保存。下一步需要配置官方应用并完成店铺授权。');
      await load();
    } catch (failure) {
      setFormError(failure instanceof Error ? failure.message : '连接草稿保存失败。');
    } finally {
      setSaving(false);
    }
  }

  async function loadAuthorization(connector: IntegrationConnectorDto, view: 'steps' | 'credentials' = 'steps') {
    const requestId = authorizationRequestRef.current + 1;
    authorizationRequestRef.current = requestId;
    authorizationMutationRef.current += 1;
    activeAuthorizationConnectorRef.current = connector.id;
    setAuthorizationView(view);
    setSelectedPlatform(null);
    setAuthorization(null);
    setAuthorizationLoading(true);
    setAuthorizationError(null);
    setAuthorizationMessage(null);
    setCredentialValues({});
    try {
      const response = await getConnectorAuthorization(connector.id);
      if (
        authorizationRequestRef.current === requestId
        && activeAuthorizationConnectorRef.current === connector.id
      ) {
        setAuthorization(response.data);
      }
    } catch (failure) {
      if (
        authorizationRequestRef.current === requestId
        && activeAuthorizationConnectorRef.current === connector.id
      ) {
        setAuthorization(null);
        setAuthorizationError(failure instanceof Error ? failure.message : '授权配置加载失败。');
      }
    } finally {
      if (authorizationRequestRef.current === requestId) {
        setAuthorizationLoading(false);
      }
    }
  }

  function closeAuthorization() {
    authorizationRequestRef.current += 1;
    authorizationMutationRef.current += 1;
    activeAuthorizationConnectorRef.current = null;
    setAuthorization(null);
    setCredentialValues({});
    setAuthorizationError(null);
    setAuthorizationMessage(null);
    setAuthorizationView(null);
  }

  function openCredentialSettings() {
    setCredentialValues({});
    setAuthorizationError(null);
    setAuthorizationMessage(null);
    setAuthorizationView('credentials');
  }

  function openAuthorizationSteps() {
    setCredentialValues({});
    setAuthorizationError(null);
    setAuthorizationMessage(null);
    setAuthorizationView('steps');
  }

  async function saveCredentials() {
    if (!authorization) return;
    const connectorId = authorization.connector.id;
    if (activeAuthorizationConnectorRef.current !== connectorId) return;
    const mutationId = authorizationMutationRef.current + 1;
    authorizationMutationRef.current = mutationId;
    const missing = authorization.credentialFields.some((item) => !credentialValues[item.key]?.trim());
    if (missing) {
      setAuthorizationError('请填写当前平台要求的全部凭证字段。');
      return;
    }
    setAuthorizationSaving(true);
    setAuthorizationError(null);
    try {
      await saveConnectorCredentials(connectorId, credentialValues);
      const refreshed = await getConnectorAuthorization(connectorId);
      if (
        activeAuthorizationConnectorRef.current !== connectorId
        || authorizationMutationRef.current !== mutationId
      ) return;
      setAuthorization(refreshed.data);
      setCredentialValues({});
      setAuthorizationMessage('平台应用凭证已加密保存，原值不会再次显示。');
      await load();
    } catch (failure) {
      if (
        activeAuthorizationConnectorRef.current === connectorId
        && authorizationMutationRef.current === mutationId
      ) {
        setAuthorizationError(failure instanceof Error ? failure.message : '平台应用凭证保存失败。');
      }
    } finally {
      if (
        activeAuthorizationConnectorRef.current === connectorId
        && authorizationMutationRef.current === mutationId
      ) {
        setAuthorizationSaving(false);
      }
    }
  }

  async function toggleManualStep(step: ConnectorAuthorizationDto['steps'][number]) {
    if (!authorization || step.completionMode !== 'manual') return;
    const connectorId = authorization.connector.id;
    if (activeAuthorizationConnectorRef.current !== connectorId) return;
    const mutationId = authorizationMutationRef.current + 1;
    authorizationMutationRef.current = mutationId;
    setAuthorizationSaving(true);
    setAuthorizationError(null);
    try {
      const response = await updateConnectorAuthorizationStep(
        connectorId,
        step.key,
        step.status !== 'completed'
      );
      if (
        activeAuthorizationConnectorRef.current !== connectorId
        || authorizationMutationRef.current !== mutationId
      ) return;
      setAuthorization(response.data);
      setAuthorizationMessage(step.status === 'completed' ? '已撤销人工确认。' : '已记录人工确认；真实平台授权仍由适配器验证。');
    } catch (failure) {
      if (
        activeAuthorizationConnectorRef.current === connectorId
        && authorizationMutationRef.current === mutationId
      ) {
        setAuthorizationError(failure instanceof Error ? failure.message : '授权步骤更新失败。');
      }
    } finally {
      if (
        activeAuthorizationConnectorRef.current === connectorId
        && authorizationMutationRef.current === mutationId
      ) {
        setAuthorizationSaving(false);
      }
    }
  }

  const rows: PlatformRow[] = platforms.map((item) => ({ ...item, coverage: '', actions: '' }));

  const columns: Array<Column<PlatformRow>> = [
    {
      key: 'label',
      title: '平台',
      width: 132,
      render: (row) => (
        <div className="platform-connectors__platform-name">
          <strong>{row.label}</strong>
        </div>
      )
    },
    {
      key: 'shopCount',
      title: '店铺数量',
      width: 96,
      render: (row) => row.shopCount > 0 ? `${row.shopCount} 个店铺` : '—'
    },
    {
      key: 'status',
      title: '授权状态',
      width: 128,
      render: (row) => (
        <div className="platform-connectors__status">
          <StatusBadge label={statusLabel(row.status)} size="sm" status={statusTone(row.status)} />
          <span>{row.connectionCount > 0 ? `${row.connectionCount} 个连接` : '尚未配置'}</span>
        </div>
      )
    },
    {
      key: 'lastSuccessfulSyncAt',
      title: '最后成功同步',
      width: 158,
      render: (row) => (
        <div className="platform-connectors__sync">
          <span>{formatSyncTime(row.lastSuccessfulSyncAt)}</span>
          <small>{row.health === 'healthy' ? '增量同步正常' : row.health === 'delayed' ? '同步延迟' : row.health === 'failed' ? '同步失败' : '尚未同步'}</small>
        </div>
      )
    },
    {
      key: 'coverage',
      title: '接入能力（订单 / 商品 / SKU / 退款 / 客服）',
      minWidth: 530,
      render: (row) => <CapabilityCoverage platform={row} />
    },
    {
      key: 'actions',
      title: '查看',
      width: 82,
      reorderable: false,
      render: (row) => (
        <button className="ds-button ds-button--ghost" onClick={() => setSelectedPlatform(row)} type="button">
          查看
        </button>
      )
    }
  ];

  return (
    <AppShell
      activeCenter={route.centerId}
      activePage={route.pageId}
      navModel={appNavCenters}
      permissions={getRuntimePermissions()}
    >
      <div className="platform-connectors">
        <PageHeader
          description="连接并授权电商平台，确认数据覆盖与同步状态。"
          primaryAction={{
            key: 'connect',
            label: '连接新平台',
            icon: <Link2 size={16} />,
            onClick: openCreate,
            disabled: !canManage || !integrationWrites
          }}
          title={route.title}
        />
        <p className="platform-connectors__description">连接并授权电商平台，确认数据正常同步，统一汇集销售、商品、退款和客服问题。</p>

        <section aria-label="平台接入步骤" className="platform-connectors__setup">
          <div className="platform-connectors__setup-heading">
            <div>
              <span>配置路径</span>
              <strong>平台后台与 Cogentia 按步骤对应</strong>
            </div>
            <Settings2 aria-hidden size={19} />
          </div>
          <ol>
            {setupSteps.map((step, index) => (
              <li key={step.title}>
                <span>{index + 1}</span>
                <div>
                  <strong>{step.title}</strong>
                  <p>{step.description}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {!canManage ? (
          <div className="platform-connectors__notice platform-connectors__notice--warning" role="status">
            <LockKeyhole size={17} />
            <span>当前账号只有查看权限。创建连接需要“平台连接管理”权限，填写或替换密钥还需要“平台凭证管理”权限。</span>
          </div>
        ) : !integrationWrites ? (
          <div className="platform-connectors__notice platform-connectors__notice--warning" role="status">
            <LockKeyhole size={17} />
            <span>当前环境尚未开放平台连接写入。管理员启用安全凭证库后，才可创建连接或替换凭证。</span>
          </div>
        ) : !canManageCredentials ? (
          <div className="platform-connectors__notice platform-connectors__notice--warning" role="status">
            <LockKeyhole size={17} />
            <span>当前账号可以管理连接和授权步骤，但填写或替换密钥仍需“平台凭证管理”权限。</span>
          </div>
        ) : null}

        {message ? (
          <div className="platform-connectors__notice platform-connectors__notice--success" role="status">
            <CheckCircle2 size={17} />
            <span>{message}</span>
          </div>
        ) : null}

        {alerts.map((item) => (
          <div className={`platform-connectors__notice platform-connectors__notice--${item.health === 'failed' || item.status === 'reauth_required' ? 'danger' : 'warning'}`} key={item.code}>
            {item.health === 'failed' ? <ShieldAlert size={17} /> : <AlertTriangle size={17} />}
            <span>{item.label}：{item.health === 'failed' ? '最近同步失败' : statusLabel(item.status)}</span>
            <button className="ds-button ds-button--ghost" onClick={() => setSelectedPlatform(item)} type="button">去处理</button>
          </div>
        ))}

        {loading ? (
          <LoadingSkeleton rows={5} variant="table" />
        ) : error ? (
          <ErrorState description={error} errorCode="INTEGRATION_CONNECTORS_LOAD_FAILED" onRetry={() => void load()} title="平台连接状态加载失败" />
        ) : (
          <>
            <section aria-label="同步健康概览" className="platform-connectors__summary">
              <div className="platform-connectors__summary-group">
                <div><strong>{summary.connected}</strong><span>已连接平台</span></div>
                <div><strong className="platform-connectors__value--success">{summary.healthy}</strong><span>正常同步</span></div>
                <div><strong>{summary.delayed}</strong><span>同步延迟</span></div>
                <div><strong className={summary.authorizationIssues ? 'platform-connectors__value--danger' : ''}>{summary.authorizationIssues}</strong><span>授权异常</span></div>
                <div><strong className={summary.failed ? 'platform-connectors__value--danger' : ''}>{summary.failed}</strong><span>同步失败</span></div>
              </div>
              <div className="platform-connectors__summary-latest">
                <RefreshCw size={17} />
                <div>
                  <span>已绑定店铺</span>
                  <strong>{summary.shops} 家</strong>
                </div>
              </div>
              <div className="platform-connectors__summary-coverage">
                <span>可接入数据能力</span>
                <div>
                  {['订单', '商品', 'SKU', '退款'].map((label) => <span key={label}><i />{label}</span>)}
                  <span><i className="platform-connectors__coverage-partial" />客服</span>
                </div>
              </div>
            </section>

            <section aria-label="平台连接列表" className="platform-connectors__table">
              <DataTable<PlatformRow>
                columns={columns}
                density="standard"
                emptyState={{ title: '尚无平台能力目录', description: '请稍后重试。' }}
                fit="fill"
                preferenceKey="integration-platform-connectors"
                rowKey="code"
                rows={rows}
              />
            </section>
          </>
        )}
      </div>

      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', onClick: () => setCreateOpen(false) },
          {
            key: 'save',
            label: saving ? '保存中' : '保存连接草稿',
            onClick: () => void saveDraft(),
            variant: 'primary',
            disabled: saving || !integrationWrites
          }
        ]}
        onClose={() => setCreateOpen(false)}
        open={createOpen}
        subtitle="本步骤不接收 App Secret 或访问令牌"
        title="新建平台连接"
        width="md"
      >
        <div className="platform-connectors__form">
          <label>
            <span>平台</span>
            <Select
              ariaLabel="平台"
              onValueChange={(value) => setPlatform(value as PlatformCode)}
              options={platformOptions}
              value={platform}
            />
          </label>
          <label>
            <span>连接名称</span>
            <input
              aria-label="连接名称"
              className="ds-input"
              maxLength={80}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="例如：阿里官方应用"
              value={displayName}
            />
          </label>
          <label>
            <span>接入方式</span>
            <Select
              ariaLabel="接入方式"
              onValueChange={(value) => setAuthMode(value as AuthMode)}
              options={authModeOptions}
              value={authMode}
            />
          </label>
          <div className="platform-connectors__security-note">
            <Clock3 size={17} />
            <span>保存后进入授权步骤。密钥会通过独立安全接口提交，列表和操作日志永不回显。</span>
          </div>
          {formError ? <p className="platform-connectors__form-error">{formError}</p> : null}
        </div>
      </DetailDrawer>

      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setSelectedPlatform(null) },
          ...(canManage && integrationWrites && selectedPlatform?.status === 'unconfigured'
            ? [{ key: 'connect', label: '创建连接草稿', onClick: () => { setSelectedPlatform(null); setPlatform(selectedPlatform.code); setDisplayName(`${selectedPlatform.label}官方应用`); setCreateOpen(true); }, variant: 'primary' as const }]
            : [])
        ]}
        onClose={() => setSelectedPlatform(null)}
        open={Boolean(selectedPlatform)}
        subtitle={selectedPlatform ? `${selectedPlatform.shopCount} 家店铺 · ${statusLabel(selectedPlatform.status)}` : undefined}
        title={selectedPlatform?.label ?? '平台详情'}
        width="lg"
      >
        {selectedPlatform ? (
          <div className="platform-connectors__detail">
            <h3>数据能力</h3>
            <CapabilityCoverage platform={selectedPlatform} />
            <h3>客服数据说明</h3>
            <p>{selectedPlatform.customerServiceNote}</p>
            <h3>连接记录</h3>
            {connectors.filter((connector) => connector.platform === selectedPlatform.code).length > 0 ? (
              connectors.filter((connector) => connector.platform === selectedPlatform.code).map((connector) => (
                <div className="platform-connectors__connector-row" key={connector.id}>
                  <div><strong>{connector.displayName}</strong><span>{connector.authMode}</span></div>
                  <div className="platform-connectors__connector-actions">
                    <StatusBadge label={statusLabel(connector.status)} size="sm" status={statusTone(connector.status)} />
                    <button
                      className="ds-button ds-button--ghost"
                      onClick={() => void loadAuthorization(connector, 'steps')}
                      type="button"
                    >
                      {canManage ? '授权步骤' : '查看授权步骤'}
                    </button>
                    <button
                      className="ds-button ds-button--ghost"
                      disabled={!canManageCredentials || !integrationWrites}
                      onClick={() => void loadAuthorization(connector, 'credentials')}
                      type="button"
                    >
                      凭证设置
                    </button>
                  </div>
                </div>
              ))
            ) : <p>尚未创建连接。创建草稿后再配置官方应用与店铺授权。</p>}
          </div>
        ) : null}
      </DetailDrawer>

      <DetailDrawer
        footerActions={[
          ...(authorization && authorizationView === 'credentials'
            ? [{ key: 'steps', label: '返回授权步骤', onClick: openAuthorizationSteps }]
            : authorization && authorizationView === 'steps' && canManageCredentials
              ? [{ key: 'credentials', label: '打开凭证设置', onClick: openCredentialSettings }]
              : []),
          { key: 'close', label: '关闭', onClick: closeAuthorization }
        ]}
        onClose={closeAuthorization}
        open={authorizationView !== null}
        subtitle={authorization ? `${authorization.platform.portalName} · ${authorization.connector.displayName}` : undefined}
        title={authorization
          ? authorizationView === 'credentials'
            ? `${authorization.platform.label}凭证设置`
            : `${authorization.platform.label}授权步骤`
          : authorizationView === 'credentials'
            ? '凭证设置'
            : '授权步骤'}
        width="lg"
      >
        {authorizationLoading ? (
          <LoadingSkeleton rows={6} variant="detail" />
        ) : authorizationError && !authorization ? (
          <ErrorState
            description={authorizationError}
            errorCode="INTEGRATION_AUTHORIZATION_LOAD_FAILED"
            title="授权配置加载失败"
          />
        ) : authorization ? (
          <div className="platform-connectors__authorization">
            <div className="platform-connectors__security-note">
              <ShieldAlert size={17} />
              <span>{authorizationView === 'credentials'
                ? '应用密钥仅在本次填写时可见，提交后加密保存；响应、列表和审计日志都不会回显原值。'
                : '按顺序完成平台后台与 Cogentia 配置；人工确认只记录进度，真实授权状态仍由平台适配器验证。'}</span>
            </div>

            {authorizationMessage ? (
              <div className="platform-connectors__notice platform-connectors__notice--success" role="status">
                <CheckCircle2 size={17} />
                <span>{authorizationMessage}</span>
              </div>
            ) : null}
            {authorizationError ? <p className="platform-connectors__form-error" role="alert">{authorizationError}</p> : null}

            {authorizationView === 'steps' ? (
            <section aria-labelledby="authorization-progress-title">
              <div className="platform-connectors__section-heading">
                <div>
                  <h3 id="authorization-progress-title">人工授权清单</h3>
                  <p>人工确认只记录操作进度，不会伪装成平台已授权。</p>
                </div>
                <span>{authorization.steps.filter((step) => step.status === 'completed').length} / {authorization.steps.length}</span>
              </div>
              <div className="platform-connectors__steps">
                {authorization.steps.map((step, index) => (
                  <article className={`platform-connectors__step platform-connectors__step--${step.status}`} key={step.key}>
                    <div className="platform-connectors__step-index">
                      {step.status === 'completed' ? <CheckCircle2 size={19} /> : <Circle size={19} />}
                      {index < authorization.steps.length - 1 ? <i /> : null}
                    </div>
                    <div>
                      <strong>{step.label}</strong>
                      <p>{step.description}</p>
                      {step.key === 'credentials_saved' ? (
                        canManageCredentials ? (
                          <button
                            className="ds-button ds-button--ghost"
                            disabled={!integrationWrites}
                            onClick={openCredentialSettings}
                            type="button"
                          >
                            {authorization.credential.configured ? '更改应用凭证' : '配置应用凭证'}
                          </button>
                        ) : (
                          <span className="platform-connectors__step-note">需要“平台凭证管理”权限</span>
                        )
                      ) : step.completionMode === 'manual' && canManage && integrationWrites ? (
                        <button
                          className="ds-button ds-button--ghost"
                          disabled={authorizationSaving}
                          onClick={() => void toggleManualStep(step)}
                          type="button"
                        >
                          {step.status === 'completed' ? '撤销人工确认' : '标记平台后台已完成'}
                        </button>
                      ) : step.completionMode === 'adapter' ? (
                        <span className="platform-connectors__step-note">等待平台适配器真实验权</span>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            </section>
            ) : null}

            {authorizationView === 'credentials' ? (
            <section aria-labelledby="credential-title">
              <div className="platform-connectors__section-heading">
                <div>
                  <h3 id="credential-title">应用凭证</h3>
                  <p>{authorization.credential.configured
                    ? `已配置 ${authorization.credential.maskedValue} · ${formatSyncTime(authorization.credential.updatedAt)} 更新`
                    : '尚未配置；保存后可随时重新填写并替换。'}</p>
                </div>
                <KeyRound size={20} />
              </div>
              {canManageCredentials ? (
                <div className="platform-connectors__credential-form">
                  {authorization.credentialFields.map((item) => (
                    <label key={item.key}>
                      <span>{item.label}</span>
                      <input
                        aria-label={item.label}
                        autoComplete={item.secret ? 'new-password' : 'off'}
                        className="ds-input"
                        maxLength={512}
                        onChange={(event) => setCredentialValues((current) => ({ ...current, [item.key]: event.target.value }))}
                        placeholder={authorization.credential.configured ? '重新填写以替换现有配置' : item.placeholder}
                        type={item.secret ? 'password' : 'text'}
                        value={credentialValues[item.key] ?? ''}
                      />
                      <small>{item.help}</small>
                    </label>
                  ))}
                  <button
                    className="ds-button ds-button--primary"
                    disabled={authorizationSaving || !integrationWrites}
                    onClick={() => void saveCredentials()}
                    type="button"
                  >
                    {authorizationSaving
                      ? '安全保存中'
                      : authorization.credential.configured
                        ? '安全替换凭证'
                        : '安全保存凭证'}
                  </button>
                </div>
              ) : (
                <div className="platform-connectors__credential-restricted">
                  <KeyRound size={18} />
                  <span>需要“平台凭证管理”权限才能填写或替换密钥。</span>
                </div>
              )}
            </section>
            ) : authorizationView === 'steps' ? (
              <section aria-labelledby="credential-summary-title">
                <div className="platform-connectors__section-heading">
                  <div>
                    <h3 id="credential-summary-title">凭证设置</h3>
                    <p>{authorization.credential.configured
                      ? `已加密保存 ${authorization.credential.maskedValue}，可通过独立入口安全替换。`
                      : '尚未保存应用标识和密钥。'}</p>
                  </div>
                  <KeyRound size={20} />
                </div>
                {canManageCredentials ? (
                  <button
                    className="ds-button ds-button--primary platform-connectors__credential-entry"
                    disabled={!integrationWrites}
                    onClick={openCredentialSettings}
                    type="button"
                  >
                    {authorization.credential.configured ? '更改凭证设置' : '打开凭证设置'}
                  </button>
                ) : (
                  <div className="platform-connectors__credential-restricted">
                    <KeyRound size={18} />
                    <span>需要“平台凭证管理”权限才能填写或替换密钥。</span>
                  </div>
                )}
              </section>
            ) : null}

            {authorizationView === 'steps' ? (
            <section aria-labelledby="permission-title">
              <div className="platform-connectors__section-heading">
                <div>
                  <h3 id="permission-title">需在平台后台申请的数据范围</h3>
                  <p>最终可用范围以平台审批和适配器验权结果为准。</p>
                </div>
              </div>
              <div className="platform-connectors__permission-grid">
                {authorization.permissionGroups.map((permission) => (
                  <article key={permission.key}>
                    <div>
                      <strong>{permission.label}</strong>
                      <span>{permission.requirement === 'required' ? '必需' : '条件支持'}</span>
                    </div>
                    <p>{permission.note}</p>
                  </article>
                ))}
              </div>
            </section>
            ) : null}
          </div>
        ) : null}
      </DetailDrawer>
    </AppShell>
  );
}
