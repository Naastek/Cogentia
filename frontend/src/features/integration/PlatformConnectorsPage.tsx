import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Database,
  ExternalLink,
  FileCheck2,
  KeyRound,
  Link2,
  RefreshCw,
  Route,
  Settings2,
  ShieldAlert,
  ShieldCheck
} from 'lucide-react';
import {
  AppShell,
  Button,
  DataTable,
  DetailDrawer,
  ErrorState,
  FeedbackNotice,
  FormField,
  LoadingState,
  PageHeader,
  Select,
  StatusBadge,
  Tabs
} from '@ds';
import type { Column } from '@ds';
import type { RouteDefinition } from '../../app/routes';
import { appNavCenters } from '../../app/routes';
import { ApiError } from '../../api/client';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { beginAppOperation } from '../../app/feedbackAdapter';
import {
  createIntegrationConnector,
  getConnectorAuthorization,
  listIntegrationConnectors,
  listIntegrationPlatforms,
  saveConnectorCredentials,
  saveConnectorSetupDraft,
  updateConnectorAuthorizationStep,
  type AuthorizationStepKey,
  type ConnectorAuthorizationDto,
  type CapabilityState,
  type ConnectorStatus,
  type IntegrationConnectorDto,
  type IntegrationPlatformDto,
  type PlatformDataDomain,
  type PlatformRequirementItem,
  type PlatformSetupProfile,
  type PlatformCode,
  type SetupDraftStepStatus
} from '../../api/services/integrationConnectors';
import { getRuntimePermissions, usePermission } from '../../lib/permission';
import './PlatformConnectorsPage.css';

type PlatformRow = IntegrationPlatformDto & Record<string, unknown> & {
  coverage: string;
  connectionPath: string;
  actions: string;
};

type TrackedAppOperation = {
  connectorId?: string;
  handle: ReturnType<typeof beginAppOperation>;
  id: string;
  scope: 'authorization' | 'create';
  token: number;
};

const capabilityLabels: Array<{ key: keyof IntegrationPlatformDto['capabilities']; label: string }> = [
  { key: 'orders', label: '订单' },
  { key: 'products', label: '商品' },
  { key: 'sku', label: 'SKU' },
  { key: 'refunds', label: '退款' },
  { key: 'customerService', label: '客服' }
];

const setupSteps = [
  { title: '选择官方接入路径', description: '先按平台确认商家自研、逐店授权或沙箱联调等真实路径。' },
  { title: '创建应用并保存凭证', description: '按平台审核应用；身份字段只进入 Cogentia 加密凭证库。' },
  { title: '申请最小只读权限', description: '订单、商品、售后等数据域逐项申请，不默认索取写权限。' },
  { title: '等待回调与店铺验权', description: 'Cogentia 生成真实入口后，才配置回调并验证每家店铺。' },
  { title: '验读、回补与监控', description: '记录真实历史边界；数据验收后再启用分析和异常告警。' }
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

function authModeLabel(mode: IntegrationConnectorDto['authMode']) {
  if (mode === 'official_oauth') return '官方店铺授权';
  if (mode === 'self_developed') return '商家自研应用';
  if (mode === 'service_provider') return '服务商应用';
  return '文件补充';
}

function capabilityLabel(state: CapabilityState) {
  if (state === 'supported') return '文档支持';
  if (state === 'conditional') return '条件开放';
  if (state === 'webhook_only') return '仅回调';
  if (state === 'file_fallback') return '文件补充';
  if (state === 'unverified') return '官方未确认';
  return '不可用';
}

function capabilityTone(state: CapabilityState) {
  if (state === 'supported') return 'supported';
  if (state === 'conditional') return 'conditional';
  if (state === 'webhook_only') return 'webhook';
  if (state === 'file_fallback') return 'fallback';
  if (state === 'unverified') return 'unverified';
  return 'unavailable';
}

function aggregateCapabilityCoverage(states: CapabilityState[]) {
  if (states.length > 0 && states.every((state) => state === 'supported')) {
    return { className: '', stateLabel: '全部确认' };
  }
  if (states.some((state) => state === 'supported' || state === 'conditional' || state === 'webhook_only' || state === 'file_fallback')) {
    return { className: 'platform-connectors__coverage-partial', stateLabel: '部分确认' };
  }
  return { className: 'platform-connectors__coverage-unverified', stateLabel: '待确认' };
}

function requirementLabel(requirement: PlatformRequirementItem['requirement']) {
  if (requirement === 'required') return '必需';
  if (requirement === 'conditional') return '条件项';
  return '可选';
}

function domainRequirementLabel(requirement: PlatformDataDomain['requirement']) {
  if (requirement === 'required') return '核心';
  if (requirement === 'recommended') return '建议';
  return '可选';
}

function availabilityLabel(availability: PlatformDataDomain['availability']) {
  if (availability === 'documented') return '官方文档已确认';
  if (availability === 'conditional') return '条件开放';
  return '官方未确认';
}

function completionModeLabel(mode: ConnectorAuthorizationDto['steps'][number]['completionMode']) {
  if (mode === 'manual') return '平台后台确认';
  if (mode === 'system') return 'Cogentia 安全保存';
  return 'Cogentia 真实验权';
}

function setupDraftStatusLabel(status: SetupDraftStepStatus) {
  if (status === 'in_progress') return '进行中';
  if (status === 'waiting_review') return '等待平台审核';
  if (status === 'blocked') return '暂时受阻';
  return '未开始';
}

function defaultSetupDraft(steps: ConnectorAuthorizationDto['steps']): ConnectorAuthorizationDto['setupDraft'] {
  return {
    version: 1,
    currentStep: steps[0]?.key ?? 'eligibility_confirmed',
    checkedItemIds: [],
    stepStatuses: {},
    revision: 0,
    lastSavedAt: null
  };
}

function normalizeAuthorization(authorization: ConnectorAuthorizationDto): ConnectorAuthorizationDto {
  const steps = authorization.steps.map((step) => ({
    ...step,
    actionUrl: step.actionUrl ?? null,
    actionLabel: step.actionLabel ?? null,
    loginRequired: step.loginRequired ?? false,
    checklist: step.checklist ?? []
  }));
  return {
    ...authorization,
    steps,
    setupDraft: authorization.setupDraft ?? defaultSetupDraft(steps)
  };
}

function OfficialLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      aria-label={`${label}（新窗口打开）`}
      className="platform-connectors__official-link"
      href={href}
      rel="noopener noreferrer"
      target="_blank"
    >
      <span>{label}</span>
      <ExternalLink aria-hidden size={14} />
    </a>
  );
}

function RequirementList({
  items,
  title
}: {
  items: PlatformRequirementItem[];
  title: string;
}) {
  return (
    <div className="platform-connectors__requirement-group">
      <strong>{title}</strong>
      <div className="platform-connectors__requirement-list">
        {items.map((item) => (
          <article key={`${item.label}-${item.detail}`}>
            <div>
              <FileCheck2 aria-hidden size={16} />
              <strong>{item.label}</strong>
              <span>{requirementLabel(item.requirement)}</span>
            </div>
            <p>{item.detail}</p>
          </article>
        ))}
      </div>
    </div>
  );
}

function DataDomainGrid({ domains }: { domains: PlatformDataDomain[] }) {
  return (
    <div className="platform-connectors__domain-grid">
      {domains.map((domainItem) => (
        <article className={`platform-connectors__domain platform-connectors__domain--${domainItem.availability}`} key={domainItem.key}>
          <header>
            <div>
              <Database aria-hidden size={17} />
              <strong>{domainItem.label}</strong>
            </div>
            <div className="platform-connectors__domain-badges">
              <span>{domainRequirementLabel(domainItem.requirement)}</span>
              <span>{availabilityLabel(domainItem.availability)}</span>
            </div>
          </header>
          <dl>
            <div><dt>采集方式</dt><dd>{domainItem.delivery}</dd></div>
            <div><dt>读取范围</dt><dd>{domainItem.scope}</dd></div>
            <div><dt>历史边界</dt><dd>{domainItem.history}</dd></div>
            <div><dt>分析用途</dt><dd>{domainItem.analytics}</dd></div>
          </dl>
          <p className="platform-connectors__domain-readiness">
            <Clock3 aria-hidden size={14} />
            {domainItem.availability === 'unverified'
              ? '官方能力与接口尚未确认，当前不会启用。'
              : '待 Cogentia 适配器验读通过后才会标记为分析就绪。'}
          </p>
        </article>
      ))}
    </div>
  );
}

function OfficialDocuments({ profile }: { profile: PlatformSetupProfile }) {
  return (
    <div className="platform-connectors__document-list">
      {profile.officialDocuments.map((document) => (
        <article key={document.url}>
          <div>
            <strong>{document.title}</strong>
            <p>{document.note}</p>
          </div>
          <OfficialLink href={document.url} label="查看官方说明" />
        </article>
      ))}
    </div>
  );
}

function ProfileOverview({ profile }: { profile: PlatformSetupProfile }) {
  return (
    <section className="platform-connectors__profile-overview" aria-label="官方接入路径">
      <div className="platform-connectors__profile-heading">
        <div>
          <span>推荐官方路径</span>
          <h3>{profile.applicationPath.title}</h3>
        </div>
        <Route aria-hidden size={20} />
      </div>
      <p>{profile.applicationPath.summary}</p>
      <dl>
        <div><dt>平台入口</dt><dd>{profile.applicationPath.location}</dd></div>
        <div><dt>授权模型</dt><dd>{profile.authorization.model}</dd></div>
        <div><dt>令牌处理</dt><dd>{profile.authorization.tokenHandling}</dd></div>
      </dl>
      <div className="platform-connectors__profile-warning">
        <ShieldAlert aria-hidden size={16} />
        <span>{profile.authorization.warning}</span>
      </div>
    </section>
  );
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
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<IntegrationPlatformDto | null>(null);
  const [platform, setPlatform] = useState<PlatformCode>('taobao');
  const [displayName, setDisplayName] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [authorization, setAuthorization] = useState<ConnectorAuthorizationDto | null>(null);
  const [authorizationView, setAuthorizationView] = useState<'steps' | 'credentials' | null>(null);
  const [authorizationLoading, setAuthorizationLoading] = useState(false);
  const [authorizationError, setAuthorizationError] = useState<string | null>(null);
  const [credentialFieldError, setCredentialFieldError] = useState<{ key: string; message: string } | null>(null);
  const [setupDraftError, setSetupDraftError] = useState<string | null>(null);
  const [credentialValues, setCredentialValues] = useState<Record<string, string>>({});
  const [authorizationSaving, setAuthorizationSaving] = useState(false);
  const [setupDraftSaveState, setSetupDraftSaveState] = useState<'idle' | 'saving' | 'saved' | 'error' | 'conflict'>('idle');
  const [authorizationClosePending, setAuthorizationClosePending] = useState(false);
  const [selectedSetupStep, setSelectedSetupStep] = useState<AuthorizationStepKey>('eligibility_confirmed');
  const authorizationRequestRef = useRef(0);
  const authorizationMutationRef = useRef(0);
  const activeAuthorizationConnectorRef = useRef<string | null>(null);
  const setupDraftDesiredRef = useRef<ConnectorAuthorizationDto['setupDraft'] | null>(null);
  const setupDraftSaveGenerationRef = useRef(0);
  const setupDraftSavingRef = useRef<number | null>(null);
  const setupDraftRevisionRef = useRef(0);
  const authorizationClosePendingRef = useRef(false);
  const createRequestRef = useRef(0);
  const mountedRef = useRef(false);
  const pendingOperationsRef = useRef(new Map<string, TrackedAppOperation>());
  const operationSequenceRef = useRef(0);

  function beginTrackedOperation(
    message: string,
    options: Parameters<typeof beginAppOperation>[1],
    scope: TrackedAppOperation['scope'],
    connectorId?: string
  ) {
    const handle = beginAppOperation(message, options);
    const operation: TrackedAppOperation = {
      connectorId,
      handle,
      id: handle.id,
      scope,
      token: operationSequenceRef.current + 1
    };
    operationSequenceRef.current = operation.token;
    pendingOperationsRef.current.set(operation.id, operation);
    return operation;
  }

  function isCurrentOperation(operation: TrackedAppOperation) {
    return pendingOperationsRef.current.get(operation.id)?.token === operation.token;
  }

  function completeTrackedOperation(
    operation: TrackedAppOperation,
    update: Parameters<TrackedAppOperation['handle']['update']>[0]
  ) {
    if (!isCurrentOperation(operation)) return;
    pendingOperationsRef.current.delete(operation.id);
    operation.handle.update(update);
  }

  function dismissTrackedOperation(operation: TrackedAppOperation) {
    if (!isCurrentOperation(operation)) return;
    pendingOperationsRef.current.delete(operation.id);
    operation.handle.dismiss();
  }

  function dismissTrackedOperations(predicate: (operation: TrackedAppOperation) => boolean) {
    for (const operation of pendingOperationsRef.current.values()) {
      if (!predicate(operation)) continue;
      pendingOperationsRef.current.delete(operation.id);
      operation.handle.dismiss();
    }
  }

  function invalidateCreateDraftSave() {
    createRequestRef.current += 1;
    dismissTrackedOperations((operation) => operation.scope === 'create');
  }

  function closeCreate() {
    invalidateCreateDraftSave();
    setSaving(false);
    setCreateOpen(false);
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      createRequestRef.current += 1;
      dismissTrackedOperations(() => true);
    };
  }, []);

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
      setError(getApiErrorMessage(failure, '平台连接状态加载失败，请稍后重试。'));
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
  const capabilityCoverage = useMemo(
    () => capabilityLabels.map((capability) => ({
      ...capability,
      ...aggregateCapabilityCoverage(platforms.map((item) => item.capabilities[capability.key]))
    })),
    [platforms]
  );
  const platformOptions = useMemo(
    () => platforms.map((item) => ({ label: item.label, value: item.code })),
    [platforms]
  );
  const createPlatform = useMemo(
    () => platforms.find((item) => item.code === platform) ?? null,
    [platform, platforms]
  );

  const alerts = platforms.filter((item) =>
    item.status === 'expiring' || item.status === 'reauth_required' || item.health === 'failed'
  );

  function openCreate() {
    invalidateCreateDraftSave();
    setPlatform('taobao');
    setDisplayName('淘宝接入草稿');
    setFormError(null);
    setCreateOpen(true);
  }

  function openCreateForPlatform(nextPlatform: IntegrationPlatformDto) {
    invalidateCreateDraftSave();
    setSelectedPlatform(null);
    setPlatform(nextPlatform.code);
    setDisplayName(`${nextPlatform.label}官方连接`);
    setFormError(null);
    setCreateOpen(true);
  }

  function changeCreatePlatform(value: PlatformCode) {
    const nextLabel = platforms.find((item) => item.code === value)?.label ?? value;
    setPlatform(value);
    setDisplayName((current) => {
      const isGeneratedName = !current.trim() || platforms.some((item) => current === `${item.label}接入草稿`);
      return isGeneratedName ? `${nextLabel}接入草稿` : current;
    });
  }

  async function saveDraft() {
    if (saving) return;
    if (displayName.trim().length < 2) {
      setFormError('连接名称至少需要 2 个字符。');
      return;
    }
    const requestId = createRequestRef.current + 1;
    createRequestRef.current = requestId;
    setSaving(true);
    setFormError(null);
    const operation = beginTrackedOperation(
      '正在保存平台连接草稿…',
      { dedupeKey: 'integration-connector-create' },
      'create'
    );
    try {
      const response = await createIntegrationConnector({
        platform,
        displayName: displayName.trim(),
        authMode: createPlatform?.setupProfile.recommendedAuthMode ?? 'official_oauth'
      });
      if (!mountedRef.current || createRequestRef.current !== requestId) {
        dismissTrackedOperation(operation);
        return;
      }
      setCreateOpen(false);
      completeTrackedOperation(operation, { message: '连接草稿已保存，已打开可继续的配置工作台。', tone: 'success' });
      await load();
      if (!mountedRef.current || createRequestRef.current !== requestId) return;
      await loadAuthorization(response.data, 'steps');
    } catch (failure) {
      if (!mountedRef.current || createRequestRef.current !== requestId) {
        dismissTrackedOperation(operation);
        return;
      }
      completeTrackedOperation(operation, {
        durationMs: 6000,
        message: getApiErrorMessage(failure, '连接草稿保存失败，请稍后重试。'),
        tone: 'error'
      });
    } finally {
      if (mountedRef.current && createRequestRef.current === requestId) {
        setSaving(false);
      }
    }
  }

  async function loadAuthorization(connector: IntegrationConnectorDto, view: 'steps' | 'credentials' = 'steps') {
    dismissTrackedOperations((operation) => operation.scope === 'authorization');
    const requestId = authorizationRequestRef.current + 1;
    authorizationRequestRef.current = requestId;
    authorizationMutationRef.current += 1;
    setupDraftSaveGenerationRef.current += 1;
    setupDraftSavingRef.current = null;
    setupDraftDesiredRef.current = null;
    setupDraftRevisionRef.current = 0;
    activeAuthorizationConnectorRef.current = connector.id;
    setAuthorizationView(view);
    setSelectedPlatform(null);
    setAuthorization(null);
    setAuthorizationLoading(true);
    setAuthorizationError(null);
    setCredentialFieldError(null);
    setSetupDraftError(null);
    setCredentialValues({});
    setAuthorizationSaving(false);
    try {
      const response = await getConnectorAuthorization(connector.id);
      if (
        authorizationRequestRef.current === requestId
        && activeAuthorizationConnectorRef.current === connector.id
      ) {
        const normalized = normalizeAuthorization(response.data);
        setupDraftDesiredRef.current = normalized.setupDraft;
        setupDraftRevisionRef.current = normalized.setupDraft.revision;
        setSelectedSetupStep(normalized.setupDraft.currentStep);
        setSetupDraftSaveState(normalized.setupDraft.lastSavedAt ? 'saved' : 'idle');
        setAuthorization(normalized);
      }
    } catch (failure) {
      if (
        authorizationRequestRef.current === requestId
        && activeAuthorizationConnectorRef.current === connector.id
      ) {
        setAuthorization(null);
        setAuthorizationError(getApiErrorMessage(failure, '授权配置加载失败，请稍后重试。'));
      }
    } finally {
      if (authorizationRequestRef.current === requestId) {
        setAuthorizationLoading(false);
      }
    }
  }

  function finishCloseAuthorization() {
    dismissTrackedOperations((operation) => operation.scope === 'authorization');
    authorizationRequestRef.current += 1;
    authorizationMutationRef.current += 1;
    setupDraftSaveGenerationRef.current += 1;
    activeAuthorizationConnectorRef.current = null;
    authorizationClosePendingRef.current = false;
    setAuthorizationClosePending(false);
    setAuthorization(null);
    setCredentialValues({});
    setupDraftDesiredRef.current = null;
    setupDraftSavingRef.current = null;
    setupDraftRevisionRef.current = 0;
    setSetupDraftSaveState('idle');
    setAuthorizationError(null);
    setCredentialFieldError(null);
    setSetupDraftError(null);
    setAuthorizationSaving(false);
    setAuthorizationView(null);
  }

  function closeAuthorization() {
    if (setupDraftSavingRef.current !== null || setupDraftSaveState === 'saving') {
      authorizationClosePendingRef.current = true;
      setAuthorizationClosePending(true);
      return;
    }
    if (setupDraftSaveState === 'error' || setupDraftSaveState === 'conflict') {
      setSetupDraftError('草稿尚未保存，请先重试保存；为避免丢失进度，当前不会关闭配置工作台。');
      return;
    }
    finishCloseAuthorization();
  }

  function openCredentialSettings() {
    setCredentialValues({});
    setAuthorizationError(null);
    setCredentialFieldError(null);
    setSetupDraftError(null);
    setAuthorizationView('credentials');
  }

  function openAuthorizationSteps() {
    setCredentialValues({});
    setAuthorizationError(null);
    setCredentialFieldError(null);
    setSetupDraftError(null);
    setAuthorizationView('steps');
  }

  function sameSetupDraftContent(
    left: ConnectorAuthorizationDto['setupDraft'],
    right: ConnectorAuthorizationDto['setupDraft']
  ) {
    return left.currentStep === right.currentStep
      && left.checkedItemIds.length === right.checkedItemIds.length
      && left.checkedItemIds.every((item) => right.checkedItemIds.includes(item))
      && Object.entries(left.stepStatuses).every(([key, status]) => right.stepStatuses[key as AuthorizationStepKey] === status)
      && Object.entries(right.stepStatuses).every(([key, status]) => left.stepStatuses[key as AuthorizationStepKey] === status);
  }

  function applyOptimisticSetupDraft(nextDraft: ConnectorAuthorizationDto['setupDraft']) {
    setupDraftDesiredRef.current = nextDraft;
    setAuthorization((current) => current ? { ...current, setupDraft: nextDraft } : current);
  }

  async function drainSetupDraftSave() {
    if (setupDraftSavingRef.current !== null || !authorization) return;
    const connectorId = authorization.connector.id;
    const saveGeneration = setupDraftSaveGenerationRef.current;
    setupDraftSavingRef.current = saveGeneration;
    setSetupDraftSaveState('saving');
    setSetupDraftError(null);
    const saveOperation = beginAppOperation('正在自动保存配置草稿…', {
      dedupeKey: `integration-setup-draft:${connectorId}`
    });
    let saveOperationSettled = false;
    try {
      while (
        setupDraftDesiredRef.current
        && activeAuthorizationConnectorRef.current === connectorId
        && setupDraftSaveGenerationRef.current === saveGeneration
      ) {
        const desired = setupDraftDesiredRef.current;
        const response = await saveConnectorSetupDraft(connectorId, {
          currentStep: desired.currentStep,
          checkedItemIds: desired.checkedItemIds,
          stepStatuses: desired.stepStatuses,
          revision: setupDraftRevisionRef.current
        });
        if (
          activeAuthorizationConnectorRef.current !== connectorId
          || setupDraftSaveGenerationRef.current !== saveGeneration
          || setupDraftSavingRef.current !== saveGeneration
        ) {
          saveOperation.dismiss();
          return;
        }
        const normalized = normalizeAuthorization(response.data);
        setupDraftRevisionRef.current = normalized.setupDraft.revision;
        const latestDesired = setupDraftDesiredRef.current;
        if (!latestDesired || sameSetupDraftContent(latestDesired, desired)) {
          setupDraftDesiredRef.current = normalized.setupDraft;
          setAuthorization((current) =>
            current?.connector.id === connectorId
              ? { ...current, setupDraft: normalized.setupDraft }
              : current
          );
          setSetupDraftSaveState('saved');
          setSetupDraftError(null);
          saveOperation.update({
            message: '配置草稿已自动保存。',
            tone: 'success'
          });
          saveOperationSettled = true;
          if (authorizationClosePendingRef.current) {
            finishCloseAuthorization();
          }
          break;
        }
        setAuthorization((current) =>
          current?.connector.id === connectorId
            ? { ...current, setupDraft: latestDesired }
            : current
        );
      }
      if (!saveOperationSettled) saveOperation.dismiss();
    } catch (failure) {
      if (
        activeAuthorizationConnectorRef.current !== connectorId
        || setupDraftSaveGenerationRef.current !== saveGeneration
        || setupDraftSavingRef.current !== saveGeneration
      ) {
        saveOperation.dismiss();
        return;
      }
      const detail = failure instanceof Error ? failure.message : '草稿保存失败。';
      const isConflict = failure instanceof ApiError
        ? failure.code === 'INTEGRATION_SETUP_DRAFT_STALE' || failure.status === 409
        : /STALE|409|冲突|其他窗口|已被.*更新/i.test(detail);
      authorizationClosePendingRef.current = false;
      setAuthorizationClosePending(false);
      setSetupDraftSaveState(isConflict ? 'conflict' : 'error');
      const saveError = getApiErrorMessage(failure, '草稿保存失败，请稍后重试。');
      setSetupDraftError(saveError);
      saveOperation.update({
        action: { label: '重试保存', onClick: () => void retrySetupDraftSave() },
        durationMs: null,
        message: isConflict ? '草稿已被其他窗口更新，请刷新后重试。' : saveError,
        tone: 'warning'
      });
      saveOperationSettled = true;
    } finally {
      if (setupDraftSavingRef.current === saveGeneration) {
        setupDraftSavingRef.current = null;
      }
    }
  }

  function queueSetupDraftSave(nextDraft: ConnectorAuthorizationDto['setupDraft']) {
    applyOptimisticSetupDraft(nextDraft);
    void drainSetupDraftSave();
  }

  function changeSelectedSetupStep(step: AuthorizationStepKey) {
    setSelectedSetupStep(step);
    if (!authorization || !canManage || !integrationWrites) return;
    const draft = setupDraftDesiredRef.current ?? authorization.setupDraft;
    queueSetupDraftSave({ ...draft, currentStep: step });
  }

  function toggleChecklistItem(itemId: string) {
    if (!authorization || !canManage || !integrationWrites) return;
    const draft = setupDraftDesiredRef.current ?? authorization.setupDraft;
    const checkedItemIds = draft.checkedItemIds.includes(itemId)
      ? draft.checkedItemIds.filter((item) => item !== itemId)
      : [...draft.checkedItemIds, itemId];
    queueSetupDraftSave({ ...draft, checkedItemIds });
  }

  function changeStepDraftStatus(step: AuthorizationStepKey, status: SetupDraftStepStatus) {
    if (!authorization || !canManage || !integrationWrites) return;
    const draft = setupDraftDesiredRef.current ?? authorization.setupDraft;
    queueSetupDraftSave({
      ...draft,
      stepStatuses: { ...draft.stepStatuses, [step]: status }
    });
  }

  async function retrySetupDraftSave() {
    if (!authorization) return;
    const connectorId = authorization.connector.id;
    const saveGeneration = setupDraftSaveGenerationRef.current;
    if (setupDraftSaveState === 'conflict') {
      setSetupDraftSaveState('saving');
      try {
        const response = await getConnectorAuthorization(connectorId);
        if (
          activeAuthorizationConnectorRef.current !== connectorId
          || setupDraftSaveGenerationRef.current !== saveGeneration
        ) return;
        const normalized = normalizeAuthorization(response.data);
        setupDraftRevisionRef.current = normalized.setupDraft.revision;
        setupDraftDesiredRef.current = normalized.setupDraft;
        setAuthorization(normalized);
        setSelectedSetupStep(normalized.setupDraft.currentStep);
        setSetupDraftError(null);
        beginAppOperation('正在刷新草稿版本…', { dedupeKey: 'integration-draft-refresh' })
          .update({ message: '已刷新为服务器上的最新草稿，请重新确认尚未保存的修改。', tone: 'info' });
        setSetupDraftSaveState(normalized.setupDraft.lastSavedAt ? 'saved' : 'idle');
      } catch (failure) {
        if (
          activeAuthorizationConnectorRef.current !== connectorId
          || setupDraftSaveGenerationRef.current !== saveGeneration
        ) return;
        setSetupDraftSaveState('error');
        setSetupDraftError(getApiErrorMessage(failure, '无法刷新草稿版本，请稍后重试。'));
      }
      return;
    }
    const pendingDraft = setupDraftDesiredRef.current ?? authorization.setupDraft;
    setSetupDraftSaveState('saving');
    setupDraftDesiredRef.current = pendingDraft;
    void drainSetupDraftSave();
  }

  function applyAuthorizationMutationResponse(nextAuthorization: ConnectorAuthorizationDto) {
    const normalized = normalizeAuthorization(nextAuthorization);
    const pendingSetupDraft = setupDraftSavingRef.current !== null
      ? setupDraftDesiredRef.current
      : null;
    if (pendingSetupDraft) {
      setAuthorization({ ...normalized, setupDraft: pendingSetupDraft });
      return;
    }
    setupDraftDesiredRef.current = normalized.setupDraft;
    setupDraftRevisionRef.current = normalized.setupDraft.revision;
    setAuthorization(normalized);
  }

  async function saveCredentials() {
    if (!authorization) return;
    const connectorId = authorization.connector.id;
    if (activeAuthorizationConnectorRef.current !== connectorId) return;
    const mutationId = authorizationMutationRef.current + 1;
    authorizationMutationRef.current = mutationId;
    const missing = authorization.credentialFields.some(
      (item) => item.required && !credentialValues[item.key]?.trim()
    );
    const missingField = authorization.credentialFields.find(
      (item) => item.required && !credentialValues[item.key]?.trim()
    );
    if (missing && missingField) {
      setCredentialFieldError({ key: missingField.key, message: '请填写此必填凭证字段。' });
      return;
    }
    const invalid = authorization.credentialFields.find((item) => {
      const value = credentialValues[item.key];
      return Boolean(value && item.validation && !new RegExp(item.validation.pattern).test(value));
    });
    if (invalid?.validation) {
      setCredentialFieldError({ key: invalid.key, message: invalid.validation.message });
      return;
    }
    const submittedFields = Object.fromEntries(
      Object.entries(credentialValues)
        .map(([key, value]) => [key, value.trim()] as const)
        .filter(([, value]) => value.length > 0)
    );
    setAuthorizationSaving(true);
    setCredentialFieldError(null);
    const operation = beginTrackedOperation(
      '正在加密保存平台应用凭证…',
      { dedupeKey: `integration-credentials-${connectorId}` },
      'authorization',
      connectorId
    );
    try {
      await saveConnectorCredentials(connectorId, submittedFields);
      const refreshed = await getConnectorAuthorization(connectorId);
      if (
        activeAuthorizationConnectorRef.current !== connectorId
        || authorizationMutationRef.current !== mutationId
      ) {
        dismissTrackedOperation(operation);
        return;
      }
      applyAuthorizationMutationResponse(refreshed.data);
      setCredentialValues({});
      completeTrackedOperation(operation, { message: '平台应用凭证已加密保存，原值不会再次显示。', tone: 'success' });
      await load();
    } catch (failure) {
      if (
        activeAuthorizationConnectorRef.current === connectorId
        && authorizationMutationRef.current === mutationId
      ) {
        completeTrackedOperation(operation, {
          durationMs: 6000,
          message: getApiErrorMessage(failure, '平台应用凭证保存失败，请稍后重试。'),
          tone: 'error'
        });
      } else {
        dismissTrackedOperation(operation);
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
    const operation = beginTrackedOperation(
      step.status === 'completed' ? '正在撤销人工确认…' : '正在记录人工确认…',
      { dedupeKey: `integration-authorization-step-${connectorId}-${step.key}` },
      'authorization',
      connectorId
    );
    try {
      const response = await updateConnectorAuthorizationStep(
        connectorId,
        step.key,
        step.status !== 'completed'
      );
      if (
        activeAuthorizationConnectorRef.current !== connectorId
        || authorizationMutationRef.current !== mutationId
      ) {
        dismissTrackedOperation(operation);
        return;
      }
      applyAuthorizationMutationResponse(response.data);
      completeTrackedOperation(operation, {
        message: step.status === 'completed' ? '已撤销人工确认。' : '已记录人工确认；真实平台授权仍由适配器验证。',
        tone: 'success'
      });
    } catch (failure) {
      if (
        activeAuthorizationConnectorRef.current === connectorId
        && authorizationMutationRef.current === mutationId
      ) {
        completeTrackedOperation(operation, {
          durationMs: 6000,
          message: getApiErrorMessage(failure, '授权步骤更新失败，请稍后重试。'),
          tone: 'error'
        });
      } else {
        dismissTrackedOperation(operation);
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

  const focusedSetupStep = authorization?.steps.find((step) => step.key === selectedSetupStep) ?? authorization?.steps[0] ?? null;
  const focusedStepIndex = focusedSetupStep ? authorization?.steps.findIndex((step) => step.key === focusedSetupStep.key) ?? -1 : -1;
  const focusedRequiredItemsComplete = focusedSetupStep
    ? focusedSetupStep.checklist.filter((item) => item.required).every((item) => authorization?.setupDraft.checkedItemIds.includes(item.id))
    : false;

  const rows: PlatformRow[] = platforms.map((item) => ({
    ...item,
    coverage: '',
    connectionPath: item.setupProfile.applicationPath.title,
    actions: ''
  }));

  const columns: Array<Column<PlatformRow>> = [
    {
      key: 'label',
      title: '平台',
      width: 120,
      render: (row) => (
        <div className="platform-connectors__platform-name">
          <strong>{row.label}</strong>
        </div>
      )
    },
    {
      key: 'connectionPath',
      title: '推荐接入路径',
      minWidth: 210,
      render: (row) => (
        <div className="platform-connectors__path">
          <strong>{row.setupProfile.applicationPath.title}</strong>
          <span>{row.setupProfile.authorization.perShop ? '逐店授权' : '应用主体校验'}</span>
        </div>
      )
    },
    {
      key: 'status',
      title: '连接状态',
      width: 128,
      render: (row) => (
        <div className="platform-connectors__status">
          <StatusBadge label={statusLabel(row.status)} size="sm" status={statusTone(row.status)} />
          <span>{row.connectionCount > 0 ? `${row.connectionCount} 个连接 · ${row.shopCount} 家店铺` : '尚未配置'}</span>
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
      title: '官方数据能力（不等于已连通）',
      minWidth: 530,
      render: (row) => <CapabilityCoverage platform={row} />
    },
    {
      key: 'actions',
      title: '查看',
      width: 82,
      reorderable: false,
      render: (row) => (
        <button
          aria-label={`查看${row.label}配置`}
          className="ds-button ds-button--ghost"
          onClick={() => setSelectedPlatform(row)}
          type="button"
        >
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
          description="按各平台官方要求完成应用、权限、店铺和数据验收，再启用自动分析与监控。"
          primaryAction={{
            key: 'connect',
            label: '连接新平台',
            icon: <Link2 size={16} />,
            onClick: openCreate,
            disabled: !canManage || !integrationWrites
          }}
          title={route.title}
        />
        <p className="platform-connectors__description">平台文档声明的能力、用户已完成的后台操作、Cogentia 已真实验读的数据会分开显示，避免把“已保存密钥”误认为“已接入数据”。</p>

        <section aria-label="平台接入步骤" className="platform-connectors__setup">
          <div className="platform-connectors__setup-heading">
            <div>
              <span>统一验收路径</span>
              <strong>每个平台要求不同，但都要经过“申请 → 验权 → 验数 → 监控”</strong>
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
          <FeedbackNotice title="只读访问" tone="warning">
            当前账号只有查看权限。创建连接需要“平台连接管理”权限，填写或替换密钥还需要“平台凭证管理”权限。
          </FeedbackNotice>
        ) : !integrationWrites ? (
          <FeedbackNotice title="当前环境为只读" tone="warning">
            当前环境尚未开放平台连接写入。管理员启用安全凭证库后，才可创建连接或替换凭证。
          </FeedbackNotice>
        ) : !canManageCredentials ? (
          <FeedbackNotice title="凭证权限受限" tone="warning">
            当前账号可以管理连接和授权步骤，但填写或替换密钥仍需“平台凭证管理”权限。
          </FeedbackNotice>
        ) : null}

        {alerts.map((item) => (
          <FeedbackNotice
            action={{ label: '去处理', onClick: () => setSelectedPlatform(item) }}
            key={item.code}
            title={item.label}
            tone={item.health === 'failed' || item.status === 'reauth_required' ? 'error' : 'warning'}
          >
            {item.health === 'failed' ? '最近同步失败' : statusLabel(item.status)}
          </FeedbackNotice>
        ))}

        {loading ? (
          <LoadingState
            description="正在读取平台目录、连接状态与同步健康度。"
            label="正在加载平台连接状态"
            skeleton={{ rows: 5, variant: 'table' }}
          />
        ) : error ? (
          <ErrorState description={error} errorCode="INTEGRATION_CONNECTORS_LOAD_FAILED" onRetry={() => void load()} title="平台连接状态加载失败" />
        ) : (
          <>
            <section aria-label="接入与同步状态概览" className="platform-connectors__summary">
              <div className="platform-connectors__summary-group">
                <div><strong>{summary.connected}</strong><span>已建连接平台</span></div>
                <div><strong className="platform-connectors__value--success">{summary.healthy}</strong><span>同步健康</span></div>
                <div><strong>{summary.delayed}</strong><span>数据延迟</span></div>
                <div><strong className={summary.authorizationIssues ? 'platform-connectors__value--danger' : ''}>{summary.authorizationIssues}</strong><span>授权异常</span></div>
                <div><strong className={summary.failed ? 'platform-connectors__value--danger' : ''}>{summary.failed}</strong><span>同步失败</span></div>
              </div>
              <div className="platform-connectors__summary-latest">
                <RefreshCw size={17} />
                <div>
                  <span>已验证店铺</span>
                  <strong>{summary.shops} 家</strong>
                </div>
              </div>
              <div className="platform-connectors__summary-coverage">
                <span>各平台官方能力确认度</span>
                <div>
                  {capabilityCoverage.map((item) => (
                    <span key={item.key}>
                      <i className={item.className} />
                      <span>{item.label}<small>{item.stateLabel}</small></span>
                    </span>
                  ))}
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
          { key: 'cancel', label: '取消', onClick: closeCreate },
          {
            key: 'save',
            label: '保存草稿并开始配置',
            loading: saving,
            loadingLabel: '正在保存',
            onClick: () => void saveDraft(),
            variant: 'primary',
            disabled: !integrationWrites
          }
        ]}
        onClose={closeCreate}
        open={createOpen}
        subtitle="先确定官方接入路径；本步骤不接收任何密钥或令牌"
        title="新建平台连接"
        width="md"
      >
        <div className="platform-connectors__form">
          <label>
            <span>平台</span>
            <Select
              ariaLabel="平台"
              onValueChange={(value) => changeCreatePlatform(value as PlatformCode)}
              options={platformOptions}
              value={platform}
            />
          </label>
          {createPlatform ? <ProfileOverview profile={createPlatform.setupProfile} /> : null}
          {createPlatform ? (
            <RequirementList
              items={createPlatform.setupProfile.applicationPath.eligibility}
              title="创建连接前先确认"
            />
          ) : null}
          {createPlatform?.setupProfile.applicationPath.alternateRoutes.length ? (
            <div className="platform-connectors__alternate-routes">
              {createPlatform.setupProfile.applicationPath.alternateRoutes.map((routeItem) => (
                <article key={routeItem.title}>
                  <div>
                    <AlertTriangle aria-hidden size={16} />
                    <strong>{routeItem.title}</strong>
                  </div>
                  <p>{routeItem.detail}</p>
                  <span>{routeItem.availability === 'separate_product' ? '请使用对应平台路径' : '当前尚未开放'}</span>
                </article>
              ))}
            </div>
          ) : null}
          <FormField error={formError ?? undefined} label="连接名称" required>
            <input
              aria-label="连接名称"
              className="ds-input"
              maxLength={80}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="例如：阿里官方应用"
              value={displayName}
            />
          </FormField>
          <FeedbackNotice tone="info">
            保存后进入该平台专属配置引导。应用凭证通过独立加密接口提交；店铺访问令牌由未来适配器回调交换，不提供手工粘贴入口。
          </FeedbackNotice>
        </div>
      </DetailDrawer>

      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setSelectedPlatform(null) },
          ...(canManage && integrationWrites && selectedPlatform?.status === 'unconfigured'
            ? [{
                key: 'connect',
                label: '创建连接草稿',
                onClick: () => openCreateForPlatform(selectedPlatform),
                variant: 'primary' as const
              }]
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
            <ProfileOverview profile={selectedPlatform.setupProfile} />
            <RequirementList
              items={selectedPlatform.setupProfile.applicationPath.eligibility}
              title="准入与准备材料"
            />
            {selectedPlatform.setupProfile.applicationPath.alternateRoutes.length ? (
              <div className="platform-connectors__alternate-routes">
                {selectedPlatform.setupProfile.applicationPath.alternateRoutes.map((routeItem) => (
                  <article key={routeItem.title}>
                    <div>
                      <AlertTriangle aria-hidden size={16} />
                      <strong>{routeItem.title}</strong>
                    </div>
                    <p>{routeItem.detail}</p>
                    <span>{routeItem.availability === 'separate_product' ? '独立路径' : 'Cogentia 当前未开放'}</span>
                  </article>
                ))}
              </div>
            ) : null}
            <section className="platform-connectors__detail-section" aria-labelledby="platform-connections-title">
              <div className="platform-connectors__section-heading">
                <div>
                  <h3 id="platform-connections-title">连接记录</h3>
                  <p>密钥保存、店铺授权、数据验读和分析就绪分别判断。</p>
                </div>
                <Link2 aria-hidden size={19} />
              </div>
            {connectors.filter((connector) => connector.platform === selectedPlatform.code).length > 0 ? (
              connectors.filter((connector) => connector.platform === selectedPlatform.code).map((connector) => (
                <div className="platform-connectors__connector-row" key={connector.id}>
                  <div>
                    <strong>{connector.displayName}</strong>
                    <span>{selectedPlatform.setupProfile.applicationPath.title}</span>
                    <small>{connector.setupProgress?.lastSavedAt
                      ? `上次自动保存 ${formatSyncTime(connector.setupProgress.lastSavedAt)} · ${connector.setupProgress.checkedItemCount}/${connector.setupProgress.totalChecklistItemCount} 项已核对`
                      : '尚未保存配置进度'}</small>
                  </div>
                  <div className="platform-connectors__connector-actions">
                    <StatusBadge label={statusLabel(connector.status)} size="sm" status={statusTone(connector.status)} />
                    <button
                      className="ds-button ds-button--ghost"
                      onClick={() => void loadAuthorization(connector, 'steps')}
                      type="button"
                    >
                      {canManage ? '继续配置' : '查看配置'}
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
            </section>
            <section className="platform-connectors__detail-section" aria-labelledby="platform-data-domains-title">
              <div className="platform-connectors__section-heading">
                <div>
                  <h3 id="platform-data-domains-title">数据域与分析准备度</h3>
                  <p>“官方文档已确认”只表示可申请；真实适配器验读前不会显示为已同步。</p>
                </div>
                <Database aria-hidden size={19} />
              </div>
              <DataDomainGrid domains={selectedPlatform.setupProfile.dataDomains} />
            </section>
            <section className="platform-connectors__detail-section" aria-labelledby="platform-security-title">
              <div className="platform-connectors__section-heading">
                <div>
                  <h3 id="platform-security-title">安全与合规要求</h3>
                  <p>{selectedPlatform.customerServiceNote}</p>
                </div>
                <ShieldCheck aria-hidden size={19} />
              </div>
              <RequirementList items={selectedPlatform.setupProfile.securityRequirements} title="平台专属要求" />
            </section>
            <section className="platform-connectors__detail-section" aria-labelledby="platform-documents-title">
              <div className="platform-connectors__section-heading">
                <div>
                  <h3 id="platform-documents-title">官方配置说明</h3>
                  <p>以下入口由平台官方维护，最终权限名称以登录后的应用控制台为准。</p>
                </div>
                <ExternalLink aria-hidden size={19} />
              </div>
              <OfficialDocuments profile={selectedPlatform.setupProfile} />
            </section>
          </div>
        ) : null}
      </DetailDrawer>

      <DetailDrawer
        footerActions={[
          {
            key: 'close',
            label: '关闭',
            loading: authorizationClosePending,
            loadingLabel: '保存后关闭',
            onClick: closeAuthorization,
            disabled: false
          }
        ]}
        onClose={closeAuthorization}
        open={authorizationView !== null}
        subtitle={authorization ? `${authorization.platform.portalName} · ${authorization.connector.displayName}` : undefined}
        title={authorization
          ? authorizationView === 'credentials'
            ? `${authorization.platform.label}凭证设置`
            : `${authorization.platform.label}配置工作台`
          : authorizationView === 'credentials'
            ? '凭证设置'
            : '配置工作台'}
        width="xl"
      >
        {authorizationLoading ? (
          <LoadingState
            description="正在读取平台要求、凭证状态与已保存的配置进度。"
            label="正在加载授权配置"
            skeleton={{ rows: 6, variant: 'detail' }}
          />
        ) : authorizationError && !authorization ? (
          <ErrorState
            description={authorizationError}
            errorCode="INTEGRATION_AUTHORIZATION_LOAD_FAILED"
            title="授权配置加载失败"
          />
        ) : authorization ? (
          <div className="platform-connectors__authorization">
            <Tabs
              active={authorizationView ?? 'steps'}
              items={[
                { key: 'steps', label: '配置引导' },
                { key: 'credentials', label: '凭证设置' }
              ]}
              onChange={(key) => {
                if (key === 'credentials') openCredentialSettings();
                else openAuthorizationSteps();
              }}
            />
            <FeedbackNotice tone="info">
              {authorizationView === 'credentials'
                ? '应用密钥仅在本次填写时可见，提交后加密保存；响应、列表和操作日志都不会回显原值。'
                : '按平台官方路径逐步完成配置；人工确认只记录操作进度，店铺授权、数据同步和分析就绪仍需完成平台校验。'}
            </FeedbackNotice>
            {authorization.setupProfile
              && authorization.connector.authMode !== authorization.setupProfile.recommendedAuthMode ? (
              <FeedbackNotice title="接入路径已更新" tone="warning">
                这是旧版连接，原接入标签为“{authModeLabel(authorization.connector.authMode)}”，当前平台指引推荐“{authModeLabel(authorization.setupProfile.recommendedAuthMode)}”。
                草稿仍可继续查看和补齐；正式保存新凭证或授权前，请先确认实际模式，若不一致请新建连接。
              </FeedbackNotice>
            ) : null}

            {authorizationView === 'steps' && focusedSetupStep ? (
              <>
                <ProfileOverview profile={authorization.setupProfile} />
                <section aria-labelledby="authorization-progress-title" className="platform-connectors__setup-workbench">
                  <div className="platform-connectors__section-heading">
                    <div>
                      <h3 id="authorization-progress-title">逐步配置与验收</h3>
                      <p>操作进度会自动保存；返回后可从上次步骤继续。</p>
                    </div>
                    <span>{authorization.steps.filter((step) => step.status === 'completed').length} / {authorization.steps.length}</span>
                  </div>
                  {setupDraftSaveState === 'error' || setupDraftSaveState === 'conflict' ? (
                    <FeedbackNotice
                      action={{ label: '重试保存', onClick: () => void retrySetupDraftSave() }}
                      tone="warning"
                    >
                      {setupDraftSaveState === 'conflict'
                        ? '草稿已被其他窗口更新，请刷新后重试。'
                        : '草稿未保存，请重试。'}
                      {setupDraftError ? ` ${setupDraftError}` : null}
                    </FeedbackNotice>
                  ) : (
                    <p className="platform-connectors__step-note">
                      <StatusBadge
                        label={setupDraftSaveState === 'saving' ? '正在保存' : setupDraftSaveState === 'saved' ? '已自动保存' : '自动保存'}
                        status={setupDraftSaveState === 'saved' ? 'success' : 'pending'}
                      />{' '}
                      {setupDraftSaveState === 'saving'
                        ? authorizationClosePending
                          ? '正在保存最后修改，完成后将自动关闭…'
                          : '正在自动保存草稿…'
                        : setupDraftSaveState === 'saved'
                          ? formatSyncTime(authorization.setupDraft.lastSavedAt)
                          : '配置进度会自动保存。'}
                    </p>
                  )}
                  <div className="platform-connectors__setup-layout">
                    <ol aria-label="配置步骤" className="platform-connectors__step-rail">
                      {authorization.steps.map((step, index) => {
                        const status = authorization.setupDraft.stepStatuses[step.key] ?? 'not_started';
                        return (
                          <li key={step.key}>
                            <button
                              aria-current={step.key === focusedSetupStep.key ? 'step' : undefined}
                              className={`platform-connectors__step-rail-button ${step.key === focusedSetupStep.key ? 'is-current' : ''}`}
                              onClick={() => changeSelectedSetupStep(step.key)}
                              type="button"
                            >
                              <span>{step.status === 'completed' ? <CheckCircle2 aria-hidden size={17} /> : index + 1}</span>
                              <strong>{step.label}</strong>
                              <small>{step.status === 'completed' ? '已完成' : setupDraftStatusLabel(status)}</small>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                    <article className="platform-connectors__focused-step">
                      <div className="platform-connectors__step-heading">
                        <div>
                          <span>第 {focusedStepIndex + 1} 步</span>
                          <h4>{focusedSetupStep.label}</h4>
                        </div>
                        <span>{completionModeLabel(focusedSetupStep.completionMode)}</span>
                      </div>
                      <p>{focusedSetupStep.description}</p>
                      <section className="platform-connectors__official-action-card" aria-label="平台配置入口">
                        <div>
                          <span>在哪个网站完成</span>
                          <strong>{authorization.platform.portalName}</strong>
                        </div>
                        {focusedSetupStep.loginRequired ? <span className="platform-connectors__login-required">需要登录平台账号</span> : null}
                        <p>{focusedSetupStep.location}</p>
                        {focusedSetupStep.actionUrl ? <OfficialLink href={focusedSetupStep.actionUrl} label={focusedSetupStep.actionLabel ?? '打开官方配置入口'} /> : null}
                        {focusedSetupStep.documentUrl ? <OfficialLink href={focusedSetupStep.documentUrl} label="查看官方说明" /> : null}
                        <small>平台控制台入口和字段可能随账号类型变化，请以登录后的当前页面为准。</small>
                      </section>
                      <dl className="platform-connectors__step-meta">
                        <div><dt>完成条件</dt><dd>{focusedSetupStep.validation}</dd></div>
                      </dl>
                      {focusedSetupStep.checklist.length ? (
                        <fieldset className="platform-connectors__checklist">
                          <legend>完成前核对</legend>
                          {focusedSetupStep.checklist.map((item) => (
                            <label key={item.id}>
                              <input
                                checked={authorization.setupDraft.checkedItemIds.includes(item.id)}
                                disabled={!canManage || !integrationWrites || focusedSetupStep.status === 'completed'}
                                onChange={() => toggleChecklistItem(item.id)}
                                type="checkbox"
                              />
                              <span>{item.label}{item.required ? '（必需）' : '（可选）'}</span>
                            </label>
                          ))}
                          {focusedSetupStep.status === 'completed' ? (
                            <small>如需修改检查项，请先撤销此步骤的人工确认。</small>
                          ) : null}
                        </fieldset>
                      ) : null}
                      <label className="platform-connectors__step-status-select">
                        <span>当前进度</span>
                        <Select
                          ariaLabel="当前进度"
                          disabled={!canManage || !integrationWrites}
                          onValueChange={(value) => changeStepDraftStatus(focusedSetupStep.key, value as SetupDraftStepStatus)}
                          options={[
                            { label: '未开始', value: 'not_started' },
                            { label: '进行中', value: 'in_progress' },
                            { label: '等待平台审核', value: 'waiting_review' },
                            { label: '暂时受阻', value: 'blocked' }
                          ]}
                          value={authorization.setupDraft.stepStatuses[focusedSetupStep.key] ?? 'not_started'}
                        />
                      </label>
                      {focusedSetupStep.blocker && focusedSetupStep.status !== 'completed' ? (
                        <span className="platform-connectors__step-blocker"><Clock3 aria-hidden size={14} />{focusedSetupStep.blocker}</span>
                      ) : null}
                      <div className="platform-connectors__focused-step-actions">
                        <button
                          className="ds-button ds-button--ghost"
                          disabled={focusedStepIndex <= 0}
                          onClick={() => focusedStepIndex > 0 && changeSelectedSetupStep(authorization.steps[focusedStepIndex - 1].key)}
                          type="button"
                        >上一步</button>
                        {focusedSetupStep.key === 'credentials_saved' && canManageCredentials ? (
                          <button className="ds-button ds-button--ghost" disabled={!integrationWrites} onClick={openCredentialSettings} type="button">配置应用凭证</button>
                        ) : null}
                        {focusedSetupStep.completionMode === 'manual' && canManage && integrationWrites ? (
                          <button
                            className="ds-button ds-button--primary"
                            disabled={authorizationSaving
                              || setupDraftSaveState === 'saving'
                              || setupDraftSaveState === 'error'
                              || setupDraftSaveState === 'conflict'
                              || (!focusedRequiredItemsComplete && focusedSetupStep.status !== 'completed')}
                            onClick={() => void toggleManualStep(focusedSetupStep)}
                            type="button"
                          >{focusedSetupStep.status === 'completed' ? '撤销人工确认' : '标记平台后台已完成'}</button>
                        ) : focusedSetupStep.completionMode === 'adapter' ? <span className="platform-connectors__step-note">需等 Cogentia 生成回调地址或完成真实验权后才可继续。</span> : null}
                        <button
                          className="ds-button ds-button--ghost"
                          disabled={focusedStepIndex >= authorization.steps.length - 1}
                          onClick={() => focusedStepIndex < authorization.steps.length - 1 && changeSelectedSetupStep(authorization.steps[focusedStepIndex + 1].key)}
                          type="button"
                        >下一步</button>
                      </div>
                    </article>
                  </div>
                </section>
              </>
            ) : null}

            {authorizationView === 'credentials' ? (
            <section aria-labelledby="credential-title">
              <div className="platform-connectors__section-heading">
                <div>
                  <h3 id="credential-title">应用身份凭证</h3>
                  <p>{authorization.credential.legacyConfigured
                    ? '检测到旧版凭证格式；请按当前官方字段重新填写，替换后才会恢复“凭证已配置”状态。'
                    : authorization.credential.configured
                      ? `已配置 ${authorization.credential.maskedValue} · ${formatSyncTime(authorization.credential.updatedAt)} 更新`
                      : '尚未配置；保存后可随时重新填写并替换。'}</p>
                </div>
                <KeyRound size={20} />
              </div>
              {canManageCredentials ? (
                <div className="platform-connectors__credential-form">
                  {authorization.credentialFields.map((item) => (
                    <FormField
                      error={credentialFieldError?.key === item.key ? credentialFieldError.message : undefined}
                      hint={item.help}
                      key={item.key}
                      label={`${item.label}${item.required ? '' : '（选填）'}`}
                      required={item.required}
                    >
                      <input
                        aria-label={item.label}
                        autoComplete={item.secret ? 'new-password' : 'off'}
                        className="ds-input"
                        maxLength={512}
                        onChange={(event) => setCredentialValues((current) => ({ ...current, [item.key]: event.target.value }))}
                        placeholder={authorization.credential.configured || authorization.credential.legacyConfigured
                          ? '重新填写以替换现有配置'
                          : item.placeholder}
                        type={item.secret ? 'password' : 'text'}
                        value={credentialValues[item.key] ?? ''}
                      />
                    </FormField>
                  ))}
                  <Button
                    disabled={!integrationWrites}
                    loading={authorizationSaving}
                    loadingLabel="正在安全保存"
                    onClick={() => void saveCredentials()}
                    variant="primary"
                  >
                    {authorization.credential.configured
                      ? '安全替换凭证'
                      : authorization.credential.legacyConfigured
                        ? '按当前规则替换凭证'
                        : '安全保存凭证'}
                  </Button>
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
                    <p>{authorization.credential.legacyConfigured
                      ? '检测到旧版凭证格式，需通过独立入口按当前平台规则重新填写。'
                      : authorization.credential.configured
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
                    {authorization.credential.configured
                      ? '更改凭证设置'
                      : authorization.credential.legacyConfigured
                        ? '替换旧版凭证'
                        : '打开凭证设置'}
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
                  <h3 id="permission-title">申请最小只读权限</h3>
                  <p>只申请自动分析所需的读取范围；最终可用性以平台审批和逐接口验读为准。</p>
                </div>
                <ShieldCheck aria-hidden size={19} />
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

            {authorizationView === 'steps' ? (
              <section aria-labelledby="authorization-domain-title">
                <div className="platform-connectors__section-heading">
                  <div>
                    <h3 id="authorization-domain-title">数据域与分析准备度</h3>
                    <p>每个数据域独立验权、回补和监控；保存应用密钥不会自动点亮这些状态。</p>
                  </div>
                  <Database aria-hidden size={19} />
                </div>
                <DataDomainGrid domains={authorization.setupProfile.dataDomains} />
              </section>
            ) : null}

            {authorizationView === 'steps' ? (
              <section aria-labelledby="authorization-security-title">
                <div className="platform-connectors__section-heading">
                  <div>
                    <h3 id="authorization-security-title">安全与合规检查</h3>
                    <p>回调、白名单、敏感字段和部署要求按平台分别执行。</p>
                  </div>
                  <ShieldCheck aria-hidden size={19} />
                </div>
                <RequirementList items={authorization.setupProfile.securityRequirements} title="本平台必须核对" />
              </section>
            ) : null}

            {authorizationView === 'steps' ? (
              <section aria-labelledby="authorization-documents-title">
                <div className="platform-connectors__section-heading">
                  <div>
                    <h3 id="authorization-documents-title">官方文档与控制台入口</h3>
                    <p>文档用于确定流程；最终权限名称和申请结果以当前应用控制台为准。</p>
                  </div>
                  <ExternalLink aria-hidden size={19} />
                </div>
                <OfficialDocuments profile={authorization.setupProfile} />
              </section>
            ) : null}
          </div>
        ) : null}
      </DetailDrawer>
    </AppShell>
  );
}
