import { SalesApprovalIntegrationSection } from './SalesApprovalIntegrationSection';
import { useEffect, useMemo, useState } from 'react';
import {
  ActionGroup,
  AppShell,
  Button,
  ConfirmDialog,
  ContextNote,
  DetailDrawer,
  ErrorState,
  FeedbackNotice,
  FormField,
  Icons,
  Input,
  LoadingState,
  Select,
  SettingsPagePattern,
  StatusBadge
} from '@ds';
import type { RouteDefinition } from '../../app/routes';
import { appNavCenters } from '../../app/routes';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { beginAppOperation } from '../../app/feedbackAdapter';
import { SourcePeopleTable } from '../../business-components/assessment/SourcePeopleTable';
import { SupplyChainIntegrationSection } from './SupplyChainIntegrationSection';
import {
  getAssessmentSourceStatus,
  getFeishuIntegration,
  saveFeishuIntegration,
  syncFeishuIntegration,
  type AssessmentSourceStatusDto,
  type FeishuIntegrationDto,
  type FeishuSourceBinding
} from '../../api/services/assessment';
import { getRuntimePermissions, usePermission } from '@lib/permission';
import './FeishuIntegrationPage.css';

type BindingDraft = FeishuSourceBinding & {
  rowId: string;
  summaryRecordIdsInput: string;
  periodRecordIdsInput: string;
};

type FeishuDraft = Omit<FeishuIntegrationDto, 'appId' | 'appSecretConfigured' | 'bindings'> & {
  appId: string;
  appSecret: string;
  sourceUrl: string;
  peopleTableId: string;
  periodTableId: string;
  summaryTableId: string;
  bindings: BindingDraft[];
  expectedRevision: number;
};

let bindingSequence = 0;

function splitIds(value: string) {
  return value.split(/[，,\n]/).map((item) => item.trim()).filter(Boolean);
}

function timeLabel(value: string | null) {
  return value ? new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '尚未同步';
}

function syncLabel(status: FeishuIntegrationDto['lastSyncStatus']) {
  if (status === 'success') return '同步完成';
  if (status === 'partial') return '部分完成';
  if (status === 'failed') return '同步失败';
  if (status === 'running') return '同步中';
  return '未同步';
}

function syncTone(status: FeishuIntegrationDto['lastSyncStatus']) {
  if (status === 'success') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'partial' || status === 'running') return 'pending';
  return 'disabled';
}

function bindingDraft(binding: FeishuSourceBinding = { personRecordId: '', detailTableId: '' }): BindingDraft {
  bindingSequence += 1;
  return {
    ...binding,
    rowId: `feishu-binding-${bindingSequence}`,
    summaryRecordIdsInput: binding.summaryRecordIds?.join(', ') ?? '',
    periodRecordIdsInput: binding.periodRecordIds?.join(', ') ?? ''
  };
}

function toDraft(value: FeishuIntegrationDto): FeishuDraft {
  return {
    ...value,
    appId: value.appId ?? '',
    appSecret: '',
    sourceUrl: value.sourceUrl ?? '',
    peopleTableId: value.peopleTableId ?? '',
    periodTableId: value.periodTableId ?? '',
    summaryTableId: value.summaryTableId ?? '',
    bindings: value.bindings.map(bindingDraft),
    expectedRevision: value.revision
  };
}

function fallback(config: FeishuIntegrationDto): AssessmentSourceStatusDto {
  return {
    configured: config.configured,
    enabled: config.enabled,
    writesEnabled: config.writesEnabled,
    lastSyncedAt: config.lastSyncedAt,
    lastSyncStatus: config.lastSyncStatus,
    lastSyncMessage: config.lastSyncMessage,
    sourceUrl: config.sourceUrl,
    peopleTableId: config.peopleTableId,
    syncIntervalMinutes: config.syncIntervalMinutes,
    mappingMode: config.bindings.length ? 'legacy' : 'people-table',
    sources: []
  };
}

function normalizeSourceStatus(value: unknown, config: FeishuIntegrationDto): AssessmentSourceStatusDto {
  return value && typeof value === 'object' && Array.isArray((value as AssessmentSourceStatusDto).sources)
    ? value as AssessmentSourceStatusDto
    : fallback(config);
}

function editableSnapshot(draft: FeishuDraft) {
  const { appSecret, bindings, ...rest } = draft;
  void appSecret;
  return {
    ...rest,
    bindings: bindings.map(({ personRecordId, detailTableId, summaryRecordIds, periodRecordIds, summaryRecordIdsInput, periodRecordIdsInput }) => ({
      personRecordId,
      detailTableId,
      summaryRecordIds,
      periodRecordIds,
      summaryRecordIdsInput,
      periodRecordIdsInput
    }))
  };
}

export function FeishuIntegrationPage({ route }: { route: RouteDefinition }) {
  const canManageIntegration = usePermission('integration.manage');
  const canManageCredentials = usePermission('integration.credentials.manage');
  const canEdit = canManageIntegration && canManageCredentials;
  const [config, setConfig] = useState<FeishuIntegrationDto | null>(null);
  const [sourceStatus, setSourceStatus] = useState<AssessmentSourceStatusDto | null>(null);
  const [draft, setDraft] = useState<FeishuDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [section, setSection] = useState<'people' | 'sync' | 'supply-chain' | 'sales-approval'>('people');

  const dirty = useMemo(
    () => !!config && !!draft && (
      draft.appSecret.length > 0 ||
      JSON.stringify(editableSnapshot(draft)) !== JSON.stringify(editableSnapshot(toDraft(config)))
    ),
    [config, draft]
  );
  const status = sourceStatus ?? (config ? fallback(config) : null);

  async function refreshSourceStatus(nextConfig: FeishuIntegrationDto) {
    // Clear stale people, URLs, and old success state before reading the new server report.
    setSourceStatus(fallback(nextConfig));
    try {
      const response = await getAssessmentSourceStatus();
      setSourceStatus(normalizeSourceStatus(response.data, nextConfig));
    } catch {
      // The saved config remains valid; the fallback deliberately exposes no stale source rows.
    }
  }

  async function load(resetDraft = true) {
    setLoading(true);
    setError(null);
    try {
      const [integration, source] = await Promise.all([getFeishuIntegration(), getAssessmentSourceStatus()]);
      setConfig(integration.data);
      setSourceStatus(normalizeSourceStatus(source.data, integration.data));
      if (resetDraft) setDraft(toDraft(integration.data));
    } catch (cause) {
      setError(getApiErrorMessage(cause, '无法读取飞书集成配置，请稍后重试。'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  function closeSettings() {
    if (dirty) setDiscardOpen(true);
    else setSettingsOpen(false);
  }

  function updateBinding(index: number, patch: Partial<BindingDraft>) {
    setDraft((current) => current ? {
      ...current,
      bindings: current.bindings.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item)
    } : current);
  }

  async function save() {
    if (!draft || !config) return;
    setSaving(true);
    const operation = beginAppOperation('正在保存飞书连接设置…', { dedupeKey: 'feishu-integration-save' });
    try {
      const response = await saveFeishuIntegration({
        enabled: draft.enabled,
        appId: draft.appId,
        ...(draft.appSecret ? { appSecret: draft.appSecret } : {}),
        sourceUrl: draft.sourceUrl,
        peopleTableId: draft.peopleTableId,
        periodTableId: draft.periodTableId,
        summaryTableId: draft.summaryTableId,
        bindings: draft.bindings.map(({ personRecordId, detailTableId, summaryRecordIdsInput, periodRecordIdsInput }) => ({
          personRecordId,
          detailTableId,
          summaryRecordIds: splitIds(summaryRecordIdsInput),
          periodRecordIds: splitIds(periodRecordIdsInput)
        })),
        expectedRevision: draft.expectedRevision
      });
      setConfig(response.data);
      setDraft(toDraft(response.data));
      await refreshSourceStatus(response.data);
      operation.update({ message: '飞书连接设置已保存。', tone: 'success' });
    } catch (cause) {
      operation.update({ message: getApiErrorMessage(cause, '飞书连接设置保存失败，请检查配置版本后重试。'), tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function sync() {
    if (!status) return;
    setSyncing(true);
    const operation = beginAppOperation('正在从飞书拉取考核数据…', { dedupeKey: 'feishu-assessment-sync' });
    try {
      const response = await syncFeishuIntegration();
      const warnings = response.data.warnings.length ? `；${response.data.warnings.join('；')}` : '';
      operation.update({
        message: `已同步 ${response.data.employeeCount} 位人员、${response.data.documentCount} 份文档${warnings}`,
        tone: response.data.warnings.length ? 'warning' : 'success'
      });
      await load(false);
    } catch (cause) {
      operation.update({ message: getApiErrorMessage(cause, '飞书同步失败，请检查应用权限和来源配置。'), tone: 'error' });
    } finally {
      setSyncing(false);
    }
  }

  const header = status ? {
    title: route.title,
    description: '来源人员与其绩效明细表的对应关系以飞书人员配置为准。',
    secondaryActions: [{
      key: 'settings',
      label: '连接设置',
      icon: <Icons.Settings2 size={16} />,
      onClick: () => setSettingsOpen(true),
      disabled: !canEdit,
      disabledReason: !canManageIntegration ? '当前账号无集成管理权限' : '当前账号无凭证管理权限'
    }],
    primaryAction: canManageIntegration ? {
      key: 'sync',
      label: '同步飞书',
      icon: <Icons.RefreshCw size={16} />,
      onClick: () => void sync(),
      disabled: !status.configured || !status.enabled || !status.writesEnabled,
      disabledReason: !status.configured ? '请先完成连接设置' : !status.enabled ? '请在连接设置中启用同步' : !status.writesEnabled ? '当前环境未开放同步写入' : undefined,
      loading: syncing,
      loadingLabel: '同步中'
    } : undefined
  } : { title: route.title };

  return <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters} permissions={getRuntimePermissions()}>
    <div className="feishu-integration">
      {loading ? <LoadingState label="正在读取飞书集成" skeleton={{ rows: 6, variant: 'detail' }} /> : error || !config || !draft || !status ? <ErrorState description={error ?? '飞书集成配置不可用。'} errorCode="FEISHU_INTEGRATION_LOAD_FAILED" onRetry={() => void load()} title="飞书集成加载失败" /> : <SettingsPagePattern
        header={header}
        summary={<section aria-label="飞书同步状态" className="feishu-integration__summary">
          <div><span className="feishu-integration__summary-label">连接</span><strong>{status.configured ? status.enabled ? '已启用' : '已保存，未启用' : '尚未配置'}</strong></div>
          <div><span className="feishu-integration__summary-label">来源映射</span><strong>{status.mappingMode === 'people-table' ? '人员配置表' : '兼容模式'}</strong></div>
          <div><span className="feishu-integration__summary-label">最近同步</span><strong>{timeLabel(status.lastSyncedAt)}</strong></div>
          <StatusBadge label={syncLabel(status.lastSyncStatus)} status={syncTone(status.lastSyncStatus)} />
        </section>}
        navigation={[
          { key: 'people', label: '来源人员', current: section === 'people', onSelect: () => setSection('people') },
          { key: 'sync', label: '同步状态', current: section === 'sync', onSelect: () => setSection('sync') },
          { key: 'sales-approval', label: '销售审批', current: section === 'sales-approval', onSelect: () => setSection('sales-approval') },
          { key: 'supply-chain', label: '供应链', current: section === 'supply-chain', onSelect: () => setSection('supply-chain') }
        ]}
        sections={section === 'people' ? [{
          key: 'people', title: '来源人员', content: <>
            {!status.configured ? <ContextNote title="完成连接后即可读取人员配置">在飞书人员配置中，为每位人员填写“绩效明细表”链接；保存连接设置并同步后，Cogentia 会读取这份关系。</ContextNote> : null}
            {status.mappingMode === 'legacy' ? <ContextNote title="正在使用兼容映射">当前仍按历史来源映射读取。请在人员配置中补齐绩效明细表链接后保存设置并同步。</ContextNote> : null}
            <SourcePeopleTable preferenceKey="feishu-integration.people" rows={status.sources} />
          </>
        }] : section === 'sync' ? [{
          key: 'sync', title: '同步状态', content: <>
            {status.lastSyncStatus === 'failed' && status.lastSyncMessage ? <FeedbackNotice title="最近一次同步失败" tone="error">{status.lastSyncMessage}</FeedbackNotice> : null}
            {status.lastSyncStatus === 'partial' && status.lastSyncMessage ? <FeedbackNotice title="部分人员未完成同步" tone="warning">{status.lastSyncMessage}</FeedbackNotice> : null}
            <dl className="feishu-integration__sync-facts">
              <div><dt className="feishu-integration__sync-fact-label">自动同步</dt><dd>每月 25 日至次月 10 日，周一至周五 9:30–18:00，每 5 分钟</dd></div>
              <div><dt className="feishu-integration__sync-fact-label">来源地址</dt><dd>{status.sourceUrl ?? '未设置'}</dd></div>
            </dl>
            {!canManageIntegration ? <ContextNote title="只读访问">当前账号可查看来源状态；同步需要考核或集成管理权限。</ContextNote> : null}
          </>
        }] : section === 'sales-approval' ? [{ key: 'sales-approval',title:'商务销售审批',content:<SalesApprovalIntegrationSection/> }] : [{ key: 'supply-chain', title: '供应链填报', content: <SupplyChainIntegrationSection /> }]}
      />}
    </div>

    <DetailDrawer
      open={settingsOpen}
      onClose={closeSettings}
      title="飞书连接设置"
      subtitle="凭据和固定表配置只在此处维护。"
      width="xl"
      footerActions={[
        { key: 'close', label: '关闭', onClick: closeSettings, disabled: saving },
        { key: 'save', label: '保存设置', variant: 'primary', onClick: () => void save(), disabled: !canEdit || !config?.writesEnabled, loading: saving, loadingLabel: '正在保存' }
      ]}
    >
      {draft && config ? <div className="feishu-integration__settings">
        {!canEdit ? <ContextNote title="当前账号只能查看">保存连接设置需要集成管理和凭证管理权限。</ContextNote> : null}
        <div className="feishu-integration__form-grid">
          <FormField label="App ID" required><Input aria-label="飞书 App ID" disabled={!canEdit || !config.writesEnabled} onChange={(event) => setDraft((current) => current && { ...current, appId: event.target.value })} value={draft.appId} /></FormField>
          <FormField hint={config.appSecretConfigured ? '已保存；留空表示不替换。' : '首次配置时必填。'} label="App Secret" required={!config.appSecretConfigured}><Input aria-label="飞书 App Secret" autoComplete="new-password" disabled={!canEdit || !config.writesEnabled} onChange={(event) => setDraft((current) => current && { ...current, appSecret: event.target.value })} placeholder={config.appSecretConfigured ? '已保存；如需替换请重新输入' : ''} type="password" value={draft.appSecret} /></FormField>
          <FormField label="绩效来源地址" required><Input aria-label="绩效来源地址" disabled={!canEdit || !config.writesEnabled} onChange={(event) => setDraft((current) => current && { ...current, sourceUrl: event.target.value })} placeholder="https://…feishu.cn/wiki/…" type="url" value={draft.sourceUrl} /></FormField>
          <FormField label="同步状态"><Select ariaLabel="同步状态" disabled={!canEdit || !config.writesEnabled} onValueChange={(value) => setDraft((current) => current && { ...current, enabled: value === 'enabled' })} options={[{ value: 'enabled', label: '启用同步' }, { value: 'disabled', label: '暂不启用' }]} value={draft.enabled ? 'enabled' : 'disabled'} /></FormField>
        </div>
        <section className="feishu-integration__data-tables">
          <h3>数据表设置</h3>
          <div className="feishu-integration__form-grid feishu-integration__form-grid--three">
            <FormField label="人员配置表 ID"><Input aria-label="人员配置表 ID" disabled={!canEdit || !config.writesEnabled} onChange={(event) => setDraft((current) => current && { ...current, peopleTableId: event.target.value })} value={draft.peopleTableId} /></FormField>
            <FormField label="月度绩效周期表 ID（选填）"><Input aria-label="月度绩效周期表 ID" disabled={!canEdit || !config.writesEnabled} onChange={(event) => setDraft((current) => current && { ...current, periodTableId: event.target.value })} value={draft.periodTableId} /></FormField>
            <FormField label="月度汇总表 ID（选填）"><Input aria-label="月度汇总表 ID" disabled={!canEdit || !config.writesEnabled} onChange={(event) => setDraft((current) => current && { ...current, summaryTableId: event.target.value })} value={draft.summaryTableId} /></FormField>
          </div>
        </section>
        <section className="feishu-integration__advanced">
          <Button aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((open) => !open)} trailingIcon={<Icons.ChevronDown size={16} />} variant="ghost">兼容旧人员映射</Button>
          {advancedOpen ? <>
            <ContextNote title="仅供历史数据过渡">人员配置表映射生效后，不需要继续维护个人记录 ID、汇总记录 ID 或周期记录 ID。</ContextNote>
            {draft.bindings.map((binding, index) => <div className="feishu-integration__legacy-row" key={binding.rowId}>
              <FormField label={`人员记录 ID ${index + 1}`}><Input aria-label={`人员记录 ID ${index + 1}`} disabled={!canEdit || !config.writesEnabled} onChange={(event) => updateBinding(index, { personRecordId: event.target.value })} value={binding.personRecordId} /></FormField>
              <FormField label={`个人绩效明细表 ID ${index + 1}`}><Input aria-label={`个人绩效明细表 ID ${index + 1}`} disabled={!canEdit || !config.writesEnabled} onChange={(event) => updateBinding(index, { detailTableId: event.target.value })} value={binding.detailTableId} /></FormField>
              <FormField label={`月度汇总记录 ID ${index + 1}`}><Input aria-label={`月度汇总记录 ID ${index + 1}`} disabled={!canEdit || !config.writesEnabled} onChange={(event) => updateBinding(index, { summaryRecordIdsInput: event.target.value })} value={binding.summaryRecordIdsInput} /></FormField>
              <FormField label={`周期记录 ID ${index + 1}`}><Input aria-label={`周期记录 ID ${index + 1}`} disabled={!canEdit || !config.writesEnabled} onChange={(event) => updateBinding(index, { periodRecordIdsInput: event.target.value })} value={binding.periodRecordIdsInput} /></FormField>
              <Button aria-label={`删除历史映射 ${index + 1}`} onClick={() => setDraft((current) => current && { ...current, bindings: current.bindings.filter((_, itemIndex) => itemIndex !== index) })} variant="ghost">删除</Button>
            </div>)}
            <ActionGroup><Button disabled={!canEdit || !config.writesEnabled} onClick={() => setDraft((current) => current && { ...current, bindings: [...current.bindings, bindingDraft()] })} variant="secondary">新增历史映射</Button></ActionGroup>
          </> : null}
        </section>
      </div> : null}
    </DetailDrawer>

    <ConfirmDialog
      cancelText="继续编辑"
      confirmText="放弃修改"
      description="未保存的连接设置将丢失。"
      onCancel={() => setDiscardOpen(false)}
      onConfirm={() => { setDraft(config ? toDraft(config) : null); setDiscardOpen(false); setSettingsOpen(false); }}
      open={discardOpen}
      title="放弃未保存的连接设置？"
    />
  </AppShell>;
}
