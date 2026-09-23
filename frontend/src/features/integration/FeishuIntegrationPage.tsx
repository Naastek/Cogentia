import { useEffect, useState } from 'react';
import { AppShell, Button, ContextNote, EmptyState, ErrorState, FeedbackNotice, FormField, Icons, Input, LoadingState, PageHeader, SectionHeader, Select, StatusBadge } from '@ds';
import type { RouteDefinition } from '../../app/routes';
import { appNavCenters } from '../../app/routes';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { beginAppOperation } from '../../app/feedbackAdapter';
import { getFeishuIntegration, saveFeishuIntegration, syncFeishuIntegration, type FeishuIntegrationDto, type FeishuSourceBinding } from '../../api/services/assessment';
import { getRuntimePermissions, usePermission } from '@lib/permission';
import './FeishuIntegrationPage.css';

type FeishuSourceBindingDraft = FeishuSourceBinding & {
  rowId: string;
  summaryRecordIdsInput: string;
  periodRecordIdsInput: string;
};

type FeishuDraft = {
  enabled: boolean;
  appId: string;
  appSecret: string;
  sourceUrl: string;
  peopleTableId: string;
  periodTableId: string;
  summaryTableId: string;
  bindings: FeishuSourceBindingDraft[];
  expectedRevision: number;
};

let sourceBindingSequence = 0;

function sourceBindingDraft(binding: FeishuSourceBinding = { personRecordId: '', detailTableId: '' }): FeishuSourceBindingDraft {
  sourceBindingSequence += 1;
  return {
    ...binding,
    rowId: `feishu-source-binding-${sourceBindingSequence}`,
    summaryRecordIdsInput: joinRecordIds(binding.summaryRecordIds),
    periodRecordIdsInput: joinRecordIds(binding.periodRecordIds)
  };
}

function toDraft(value: FeishuIntegrationDto): FeishuDraft {
  return {
    enabled: value.enabled,
    appId: value.appId ?? '',
    appSecret: '',
    sourceUrl: value.sourceUrl ?? '',
    peopleTableId: value.peopleTableId ?? '',
    periodTableId: value.periodTableId ?? '',
    summaryTableId: value.summaryTableId ?? '',
    bindings: value.bindings.map(sourceBindingDraft),
    expectedRevision: value.revision
  };
}

function syncLabel(status: FeishuIntegrationDto['lastSyncStatus']) {
  if (status === 'success') return '同步完成';
  if (status === 'failed') return '同步失败';
  if (status === 'running') return '同步中';
  return '未同步';
}

function syncTone(status: FeishuIntegrationDto['lastSyncStatus']) {
  if (status === 'success') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'running') return 'pending';
  return 'disabled';
}

function splitRecordIds(value: string) {
  return value.split(/[，,\n]/).map((item) => item.trim()).filter(Boolean);
}

function joinRecordIds(value?: string[]) {
  return value?.join(', ') ?? '';
}

function timeLabel(value: string | null) {
  if (!value) return '尚未同步';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
}

export function FeishuIntegrationPage({ route }: { route: RouteDefinition }) {
  const canManageIntegration = usePermission('integration.manage');
  const canManageCredentials = usePermission('integration.credentials.manage');
  const canEditConfig = canManageIntegration && canManageCredentials;
  const [config, setConfig] = useState<FeishuIntegrationDto | null>(null);
  const [draft, setDraft] = useState<FeishuDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const response = await getFeishuIntegration();
      setConfig(response.data);
      setDraft(toDraft(response.data));
    } catch (cause) {
      setError(getApiErrorMessage(cause, '无法读取飞书集成配置，请稍后重试。'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  function updateBinding(index: number, patch: Partial<FeishuSourceBindingDraft>) {
    setDraft((current) => current ? {
      ...current,
      bindings: current.bindings.map((binding, itemIndex) => itemIndex === index ? { ...binding, ...patch } : binding)
    } : current);
  }

  async function save() {
    if (!draft || !config) return;
    setSaving(true);
    const operation = beginAppOperation('正在保存飞书集成配置…', { dedupeKey: 'feishu-integration-save' });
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
          personRecordId, detailTableId,
          summaryRecordIds: splitRecordIds(summaryRecordIdsInput),
          periodRecordIds: splitRecordIds(periodRecordIdsInput)
        })),
        expectedRevision: draft.expectedRevision
      });
      setConfig(response.data);
      setDraft(toDraft(response.data));
      operation.update({ message: '飞书集成配置已保存。', tone: 'success' });
    } catch (cause) {
      operation.update({ message: getApiErrorMessage(cause, '飞书集成配置保存失败，请检查来源地址、表格 ID 与版本。'), tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function sync() {
    if (!config) return;
    setSyncing(true);
    const operation = beginAppOperation('正在从飞书拉取考核数据…', { dedupeKey: 'feishu-assessment-sync' });
    try {
      const response = await syncFeishuIntegration();
      const warningText = response.data.warnings.length > 0 ? `；${response.data.warnings.join('；')}` : '';
      operation.update({ message: `已同步 ${response.data.employeeCount} 位员工、${response.data.documentCount} 份月度文档${warningText}`, tone: 'success' });
      await load();
    } catch (cause) {
      operation.update({ message: getApiErrorMessage(cause, '飞书同步失败，请检查应用权限和来源配置。'), tone: 'error' });
    } finally {
      setSyncing(false);
    }
  }

  return (
    <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <div className="feishu-integration">
        <PageHeader
          description="连接飞书多维表格，按受控来源同步员工月度目标与评分，并生成可预览的归档文档。"
          primaryAction={canManageIntegration ? { key: 'sync', label: '立即拉取', icon: <Icons.RefreshCw size={16} />, onClick: () => void sync(), disabled: !config?.configured || !config.enabled || !config.writesEnabled, loading: syncing, loadingLabel: '同步中' } : undefined}
          title={route.title}
        />

        {loading ? <LoadingState label="正在读取飞书集成配置" skeleton={{ rows: 6, variant: 'detail' }} /> : error || !config || !draft ? (
          <ErrorState description={error ?? '飞书集成配置不可用。'} errorCode="FEISHU_INTEGRATION_LOAD_FAILED" onRetry={() => void load()} title="飞书集成加载失败" />
        ) : (
          <>
            <section aria-label="飞书集成状态" className="feishu-integration__status">
              <div><span className="feishu-integration__status-label">连接状态</span><strong className="feishu-integration__status-value">{config.configured ? (config.enabled ? '已启用' : '已保存，未启用') : '尚未配置'}</strong></div>
              <div><span className="feishu-integration__status-label">最近同步</span><strong className="feishu-integration__status-value">{timeLabel(config.lastSyncedAt)}</strong></div>
              <div><span className="feishu-integration__status-label">同步频率</span><strong className="feishu-integration__status-value">{config.syncIntervalMinutes === 1440 ? '每日自动拉取' : `每 ${config.syncIntervalMinutes} 分钟`}</strong></div>
              <StatusBadge label={syncLabel(config.lastSyncStatus)} status={syncTone(config.lastSyncStatus)} />
            </section>

            {config.lastSyncStatus === 'failed' && config.lastSyncMessage ? <FeedbackNotice tone="error" title="最近一次同步失败">{config.lastSyncMessage}</FeedbackNotice> : null}
            {!canManageIntegration ? <ContextNote title="只读访问">当前账号可查看接入状态；手动同步需要集成管理权限，保存来源与密钥还需要凭证管理权限。</ContextNote> : null}
            {canManageIntegration && !canManageCredentials ? <ContextNote title="凭证权限受限">当前账号可立即拉取，不能查看、填写或替换应用密钥，也不能修改来源配置。</ContextNote> : null}
            {!config.writesEnabled ? <ContextNote title="当前环境不允许写入">当前环境仅支持查看配置。启用安全凭证库与后端写入后，才能保存或同步。</ContextNote> : null}

            <section aria-label="飞书应用配置" className="feishu-integration__section">
              <SectionHeader description="应用密钥只在保存时提交到后端安全凭证库，页面不会再次显示。" title="1. 企业自建应用与只读权限" />
              <div className="feishu-integration__guide">
                <article><span>01</span><div><strong>创建企业自建应用</strong><p>在飞书开放平台创建内部应用，并取得 App ID 与 App Secret。</p></div></article>
                <article><span>02</span><div><strong>申请最小只读权限</strong><p>申请多维表格记录读取与知识库节点读取权限，无需申请写入飞书数据的权限。</p></div></article>
                <article><span>03</span><div><strong>授予该多维表格可读</strong><p>把应用加入绩效管理 Base 的协作者或按企业权限流程授权，然后在下方填入来源与表格 ID。</p></div></article>
              </div>
              <div className="feishu-integration__form-grid">
                <FormField hint={config.appSecretConfigured ? '已保存密钥；留空表示不替换。' : '首次配置时必填。'} label="App ID" required><Input aria-label="飞书 App ID" disabled={!canEditConfig || !config.writesEnabled} onChange={(event) => setDraft((item) => item && ({ ...item, appId: event.target.value }))} value={draft.appId} /></FormField>
                <FormField label="App Secret" required={!config.appSecretConfigured}><Input aria-label="飞书 App Secret" autoComplete="new-password" disabled={!canEditConfig || !config.writesEnabled} onChange={(event) => setDraft((item) => item && ({ ...item, appSecret: event.target.value }))} placeholder={config.appSecretConfigured ? '已保存；如需替换请重新输入' : ''} type="password" value={draft.appSecret} /></FormField>
                <FormField hint="支持飞书 Wiki 或多维表格 Base 地址。" label="绩效来源地址" required><Input aria-label="绩效来源地址" disabled={!canEditConfig || !config.writesEnabled} onChange={(event) => setDraft((item) => item && ({ ...item, sourceUrl: event.target.value }))} placeholder="https://…feishu.cn/wiki/…" type="url" value={draft.sourceUrl} /></FormField>
                <FormField label="同步状态"><Select ariaLabel="同步状态" disabled={!canEditConfig || !config.writesEnabled} onValueChange={(value) => setDraft((item) => item && ({ ...item, enabled: value === 'enabled' }))} options={[{ value: 'enabled', label: '启用自动同步' }, { value: 'disabled', label: '暂不启用' }]} value={draft.enabled ? 'enabled' : 'disabled'} /></FormField>
              </div>
            </section>

            <section aria-label="来源表配置" className="feishu-integration__section">
              <SectionHeader description="Cogentia 会从这些受控表读取人员、月度周期和汇总信息。" title="2. 固定来源表" />
              <div className="feishu-integration__form-grid feishu-integration__form-grid--three">
                <FormField label="人员配置表 ID" required><Input aria-label="人员配置表 ID" disabled={!canEditConfig || !config.writesEnabled} onChange={(event) => setDraft((item) => item && ({ ...item, peopleTableId: event.target.value }))} placeholder="tbl…" value={draft.peopleTableId} /></FormField>
                <FormField label="月度绩效周期表 ID" required><Input aria-label="月度绩效周期表 ID" disabled={!canEditConfig || !config.writesEnabled} onChange={(event) => setDraft((item) => item && ({ ...item, periodTableId: event.target.value }))} placeholder="tbl…" value={draft.periodTableId} /></FormField>
                <FormField label="月度汇总表 ID" required><Input aria-label="月度汇总表 ID" disabled={!canEditConfig || !config.writesEnabled} onChange={(event) => setDraft((item) => item && ({ ...item, summaryTableId: event.target.value }))} placeholder="tbl…" value={draft.summaryTableId} /></FormField>
              </div>
            </section>

            <section aria-label="人员来源映射" className="feishu-integration__section">
              <SectionHeader
                action={canEditConfig && config.writesEnabled ? <Button onClick={() => setDraft((item) => item && ({ ...item, bindings: [...item.bindings, sourceBindingDraft()] }))} variant="secondary">新增人员映射</Button> : undefined}
                description="每位员工的明细表由人员记录 ID 锁定。来源表未建立人员关联时，必须显式指定相应汇总记录。"
                title="3. 人员与绩效明细表映射"
              />
              <ContextNote title="来源关联说明">如果月度汇总表缺少人员关联字段，不能按姓名自动匹配。请为每位员工填入对应的月度汇总记录 ID；仅配置显式记录 ID 时可查看文档。正式归档还需要汇总记录具备稳定员工编号或人员关联字段，建议后续在飞书补充该关联。</ContextNote>
              <div className="feishu-integration__binding-list">
                {draft.bindings.length === 0 ? <EmptyState description="新增来源人员映射后，Cogentia 才能读取该员工的绩效明细。" title="尚未添加员工映射" /> : draft.bindings.map((binding, index) => (
                  <article className="feishu-integration__source-binding" key={binding.rowId}>
                    <div className="feishu-integration__binding-heading"><strong>员工来源映射 {index + 1}</strong>{canEditConfig && config.writesEnabled ? <Button aria-label={`删除员工来源映射 ${index + 1}`} onClick={() => setDraft((item) => item && ({ ...item, bindings: item.bindings.filter((_, itemIndex) => itemIndex !== index) }))} variant="ghost">删除</Button> : null}</div>
                    <div className="feishu-integration__form-grid feishu-integration__form-grid--two">
                      <FormField label="人员记录 ID" required><Input aria-label={`人员记录 ID ${index + 1}`} disabled={!canEditConfig || !config.writesEnabled} onChange={(event) => updateBinding(index, { personRecordId: event.target.value })} placeholder="rec…" value={binding.personRecordId} /></FormField>
                      <FormField label="个人绩效明细表 ID" required><Input aria-label={`个人绩效明细表 ID ${index + 1}`} disabled={!canEditConfig || !config.writesEnabled} onChange={(event) => updateBinding(index, { detailTableId: event.target.value })} placeholder="tbl…" value={binding.detailTableId} /></FormField>
                      <FormField hint="没有人员关联字段时必填，可填多个。" label="月度汇总记录 ID（逗号分隔）" required><Input aria-label={`月度汇总记录 ID ${index + 1}`} disabled={!canEditConfig || !config.writesEnabled} onChange={(event) => updateBinding(index, { summaryRecordIdsInput: event.target.value })} placeholder="rec…, rec…" value={binding.summaryRecordIdsInput} /></FormField>
                      <FormField hint="当周期表无法按员工关联时填写。" label="周期记录 ID（可选）"><Input aria-label={`周期记录 ID ${index + 1}`} disabled={!canEditConfig || !config.writesEnabled} onChange={(event) => updateBinding(index, { periodRecordIdsInput: event.target.value })} placeholder="rec…, rec…" value={binding.periodRecordIdsInput} /></FormField>
                    </div>
                  </article>
                ))}
              </div>
            </section>
            <div className="feishu-integration__footer-actions"><Button disabled={!canEditConfig || !config.writesEnabled} loading={saving} loadingLabel="正在保存" onClick={() => void save()} variant="primary">保存飞书配置</Button></div>
          </>
        )}
      </div>
    </AppShell>
  );
}
