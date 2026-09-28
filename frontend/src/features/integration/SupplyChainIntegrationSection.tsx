import { useEffect, useMemo, useState } from 'react';
import { Button, ContextNote, DetailDrawer, FormField, Input, LoadingState, Select, StatusBadge, Switch } from '@ds';
import { beginAppOperation } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  getSupplyChainIntegration,
  saveSupplyChainIntegration,
  type SupplyChainIntegrationConfig,
  type SupplyChainTableIds
} from '../../api/services/supplyChain';
import { usePermission } from '@lib/permission';

type Draft = {
  enabled: boolean;
  sourceUrl: string;
  tableIds: Required<Record<keyof SupplyChainTableIds, string>>;
  syncIntervalMinutes: string;
};

const tableLabels: Array<{ key: keyof SupplyChainTableIds; label: string }> = [
  { key: 'warehouses', label: '仓库表' },
  { key: 'batches', label: '批次表' },
  { key: 'periods', label: '期间填报表' },
  { key: 'policies', label: '效期与补货规则表' },
  { key: 'arrivals', label: '到货计划表' }
];

function toDraft(config: SupplyChainIntegrationConfig): Draft {
  return {
    enabled: config.enabled,
    sourceUrl: config.sourceUrl ?? '',
    tableIds: {
      warehouses: config.tableIds.warehouses ?? '',
      batches: config.tableIds.batches ?? '',
      periods: config.tableIds.periods ?? '',
      policies: config.tableIds.policies ?? '',
      arrivals: config.tableIds.arrivals ?? ''
    },
    syncIntervalMinutes: String(config.syncIntervalMinutes ?? 1440)
  };
}

function statusTone(status: SupplyChainIntegrationConfig['lastSyncStatus']) {
  if (status === 'success') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'running' || status === 'partial') return 'pending';
  return 'disabled';
}

function statusLabel(status: SupplyChainIntegrationConfig['lastSyncStatus']) {
  if (status === 'success') return '同步完成';
  if (status === 'failed') return '同步失败';
  if (status === 'partial') return '部分完成';
  if (status === 'running') return '同步中';
  return '未同步';
}

function validUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function validTableId(value: string) {
  return /^tbl[A-Za-z0-9]+$/.test(value);
}

export function SupplyChainIntegrationSection() {
  const canManage = usePermission('integration.manage');
  const [config, setConfig] = useState<SupplyChainIntegrationConfig | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validation, setValidation] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const response = await getSupplyChainIntegration();
      setConfig(response.data);
      setDraft(toDraft(response.data));
    } catch (cause) {
      setError(getApiErrorMessage(cause, '无法读取供应链飞书连接，请稍后重试。'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  const disabledReason = !canManage ? '当前账号没有集成管理权限' : !config?.writesEnabled ? '当前环境未开放集成配置写入' : undefined;
  const summary = useMemo(() => config ? {
    connection: config.configured ? config.enabled ? '已启用' : '已保存，未启用' : '尚未配置',
    credentials: config.credentialsConfigured === false ? '未检测到共享应用凭据' : '复用现有飞书应用凭据'
  } : null, [config]);

  async function save() {
    if (!config || !draft) return;
    const tableValues = tableLabels.map((item) => draft.tableIds[item.key]);
    if (!validUrl(draft.sourceUrl) || tableValues.some((value) => !validTableId(value))) {
      setValidation('请填写有效的飞书 Wiki 地址和全部 tbl 开头的数据表 ID。');
      return;
    }
    setValidation(null);
    setSaving(true);
    const operation = beginAppOperation('正在保存供应链飞书连接…', { dedupeKey: 'supply-chain-integration-save' });
    try {
      const response = await saveSupplyChainIntegration({
        expectedRevision: config.revision,
        enabled: draft.enabled,
        sourceUrl: draft.sourceUrl.trim() || null,
        tableIds: draft.tableIds,
        syncIntervalMinutes: Number(draft.syncIntervalMinutes)
      });
      setConfig(response.data);
      setDraft(toDraft(response.data));
      setOpen(false);
      operation.update({ message: '供应链飞书连接已保存。', tone: 'success' });
    } catch (cause) {
      operation.update({ message: getApiErrorMessage(cause, '供应链飞书连接保存失败，请检查版本后重试。'), tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingState label="正在读取供应链连接" skeleton={{ rows: 3, variant: 'detail' }} />;
  if (error || !config || !draft || !summary) return <ContextNote title="供应链飞书连接不可用">{error ?? '配置尚未返回。'}</ContextNote>;

  return <>
    <div className="feishu-integration__supply-summary">
      <div><span className="feishu-integration__summary-label">连接</span><strong>{summary.connection}</strong></div>
      <div><span className="feishu-integration__summary-label">凭据</span><strong>{summary.credentials}</strong></div>
      <div><span className="feishu-integration__summary-label">上次同步</span><strong>{config.lastSyncedAt ? new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(config.lastSyncedAt)) : '尚未同步'}</strong></div>
      <StatusBadge label={statusLabel(config.lastSyncStatus)} status={statusTone(config.lastSyncStatus)} />
    </div>
    {!config.credentialsConfigured ? <ContextNote title="需先配置共享飞书应用凭据">供应链不单独保存 App Secret；请先由有权限的管理员完成飞书应用连接。</ContextNote> : null}
    {config.lastSyncMessage ? <ContextNote title="最近同步信息">{config.lastSyncMessage}</ContextNote> : null}
    <Button disabled={Boolean(disabledReason)} disabledReason={disabledReason} onClick={() => { setValidation(null); setOpen(true); }} variant="secondary">供应链连接设置</Button>
    <DetailDrawer
      footerActions={[
        { key: 'cancel', label: '取消', onClick: () => setOpen(false), disabled: saving },
        { key: 'save', label: '保存设置', variant: 'primary', onClick: () => void save(), disabled: Boolean(disabledReason), loading: saving, loadingLabel: '正在保存' }
      ]}
      onClose={() => setOpen(false)}
      open={open}
      subtitle="复用现有飞书应用凭据，仅维护供应链 Wiki 与数据表映射。"
      title="供应链飞书连接设置"
      width="xl"
    >
      <div className="feishu-integration__settings">
        <ContextNote title="填报粒度">按仓库 × 货品 × 批次填写期初、入库、出库和盘点结存；空白代表未填写，不等于零。</ContextNote>
        {validation ? <ContextNote title="无法保存">{validation}</ContextNote> : null}
        <FormField label="供应链 Wiki 地址" required={draft.enabled}><Input aria-label="供应链 Wiki 地址" disabled={Boolean(disabledReason)} onChange={(event) => setDraft((current) => current && { ...current, sourceUrl: event.target.value })} placeholder="https://…feishu.cn/wiki/…" type="url" value={draft.sourceUrl} /></FormField>
        <Switch checked={draft.enabled} disabled={Boolean(disabledReason)} label="启用供应链同步" onCheckedChange={(enabled) => setDraft((current) => current && { ...current, enabled })} />
        <div className="feishu-integration__form-grid">
          {tableLabels.map((item) => <FormField key={item.key} label={item.label} required={draft.enabled}><Input aria-label={item.label} disabled={Boolean(disabledReason)} onChange={(event) => setDraft((current) => current && { ...current, tableIds: { ...current.tableIds, [item.key]: event.target.value } })} placeholder="tbl…" value={draft.tableIds[item.key]} /></FormField>)}
          <FormField label="同步频率"><Select ariaLabel="供应链同步频率" disabled={Boolean(disabledReason)} onValueChange={(syncIntervalMinutes) => setDraft((current) => current && { ...current, syncIntervalMinutes })} options={[{ value: '60', label: '每 60 分钟' }, { value: '360', label: '每 6 小时' }, { value: '1440', label: '每日一次' }]} value={draft.syncIntervalMinutes} /></FormField>
        </div>
      </div>
    </DetailDrawer>
  </>;
}
