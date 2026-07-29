import { useEffect, useMemo, useState } from 'react';
import { Button, DataTable, ErrorState, FeedbackNotice, LoadingState, Select, StatusBadge } from '@ds';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import type { Column } from '@ds/components';
import { usePermission } from '@lib/permission';
import { businessDateInShanghai } from '../../lib/businessDate';
import { listWarehouses, type WarehouseRecord } from '../../api/services/inventory';
import {
  createWarehouseSalesRule,
  listWarehouseSalesRules,
  updateWarehouseSalesRule,
  type WarehouseSalesAmountGranularity,
  type WarehouseSalesRuleRecord
} from '../../api/services/platformShops';
import './DataImportSettingsPage.css';

type RuleForm = {
  warehouseId: string;
  templateType: string;
  amountField: string;
  amountGranularity: WarehouseSalesAmountGranularity;
  effectiveFrom: string;
};

const templateOptions = [
  { label: '安徽润佳出库模板', value: 'runjia_chuzhou' },
  { label: '湖南郴州景发出库模板', value: 'jingfa_chenzhou' }
];

const amountFieldsByTemplate: Record<string, string[]> = {
  runjia_chuzhou: ['货品成交总价'],
  jingfa_chenzhou: ['买家实付']
};

function today() {
  return businessDateInShanghai();
}

function initialForm(): RuleForm {
  return { warehouseId: '', templateType: 'runjia_chuzhou', amountField: '货品成交总价', amountGranularity: 'line', effectiveFrom: today() };
}

function granularityLabel(value: WarehouseSalesAmountGranularity) {
  return value === 'package' ? '包裹金额' : 'SKU 行金额';
}

function templateLabel(value: string) {
  return templateOptions.find((option) => option.value === value)?.label ?? value;
}

export function WarehouseSalesRulePanel({ futureWriteApis = false }: { futureWriteApis?: boolean }) {
  const canManage = usePermission('dealerPrice.manage');
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [rules, setRules] = useState<WarehouseSalesRuleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  const [form, setForm] = useState<RuleForm>(initialForm);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(null);
    void Promise.all([listWarehouses(), listWarehouseSalesRules()])
      .then(([warehouseResponse, ruleResponse]) => {
        if (!mounted) return;
        setWarehouses(warehouseResponse.data.filter((warehouse) => warehouse.status !== 'archived' && warehouse.status !== '已归档'));
        setRules(ruleResponse.data);
      })
      .catch((loadError) => {
        if (mounted) setError(loadError instanceof Error ? loadError.message : '仓库销售额字段规则加载失败。');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const rows = useMemo(
    () =>
      rules.map((rule) => ({
        ...rule,
        warehouseName: rule.warehouseName || warehouses.find((warehouse) => warehouse.id === rule.warehouseId)?.name || rule.warehouseId,
        templateLabel: templateLabel(rule.templateType),
        granularityLabel: granularityLabel(rule.amountGranularity),
        versionLabel: `V${rule.version}`,
        actions: ''
      })),
    [rules, warehouses]
  );

  const columns: Array<Column<(typeof rows)[number]>> = [
    { key: 'warehouseName', title: '仓库', sortable: true },
    { key: 'templateLabel', title: '导入模板', sortable: true },
    { key: 'amountField', title: '销售额字段', sortable: true },
    { key: 'granularityLabel', title: '金额粒度', sortable: true },
    { key: 'effectiveFrom', title: '生效日期', sortable: true, width: 120 },
    { key: 'versionLabel', title: '版本', width: 80 },
    {
      key: 'status',
      title: '状态',
      width: 104,
      render: (row) => <StatusBadge label={row.status === 'active' ? '启用' : '已归档'} status={row.status === 'active' ? 'active' : 'locked'} size="sm" />
    },
    ...(canManage && futureWriteApis
      ? ([
          {
            key: 'actions',
            title: '操作',
            width: 96,
            render: (row) =>
              row.status === 'active' ? (
                <Button loading={saving} loadingLabel="正在归档" onClick={() => void archiveRule(row)}>归档</Button>
              ) : null
          }
        ] as Array<Column<(typeof rows)[number]>>)
      : [])
  ];

  function updateTemplate(templateType: string) {
    const amountField = amountFieldsByTemplate[templateType]?.[0] ?? '';
    setForm((current) => ({ ...current, templateType, amountField }));
  }

  function updateWarehouse(warehouseId: string) {
    const warehouse = warehouses.find((row) => row.id === warehouseId);
    const templateType = warehouse && /湖南|郴州|景发/.test(warehouse.name) ? 'jingfa_chenzhou' : 'runjia_chuzhou';
    setForm((current) => ({ ...current, warehouseId, templateType, amountField: amountFieldsByTemplate[templateType]?.[0] ?? '' }));
  }

  async function saveRule() {
    if (!form.warehouseId || !form.amountField) {
      setValidationMessage('请选择仓库和销售额字段。');
      return;
    }
    const operation = beginAppOperation('正在保存仓库销售额字段规则…', { dedupeKey: 'warehouse-sales-rule-save' });
    setSaving(true);
    setValidationMessage(null);
    try {
      const response = await createWarehouseSalesRule({ ...form, status: 'active' });
      setRules((current) => [...current.filter((rule) => !(rule.warehouseId === response.data.warehouseId && rule.templateType === response.data.templateType)), response.data]);
      setEditing(false);
      setForm(initialForm());
      operation.update({ message: '仓库销售额字段规则已保存。', tone: 'success' });
    } catch (saveError) {
      operation.dismiss();
      notifyApiError(saveError, '仓库销售额字段规则保存失败。', { dedupeKey: 'warehouse-sales-rule-save' });
    } finally {
      setSaving(false);
    }
  }

  async function archiveRule(rule: WarehouseSalesRuleRecord) {
    const operation = beginAppOperation('正在归档仓库销售额字段规则…', { dedupeKey: `warehouse-sales-rule-archive-${rule.id}` });
    setSaving(true);
    try {
      const response = await updateWarehouseSalesRule(rule.id, { status: 'archived', effectiveFrom: today() });
      setRules((current) => current.map((item) => (item.id === rule.id ? response.data : item)));
      operation.update({ message: '仓库销售额字段规则已归档。', tone: 'success' });
    } catch (archiveError) {
      operation.dismiss();
      notifyApiError(archiveError, '仓库销售额字段规则归档失败。', { dedupeKey: `warehouse-sales-rule-archive-${rule.id}` });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="仓库销售额字段规则" className="data-import-settings-page__panel">
      <div className="data-import-settings-page__section-header">
        <div>
          <h2>仓库销售额字段规则</h2>
          <p className="ds-value ds-value--muted">按仓库和导入模板选择允许的金额列；包裹金额按订单与快递单去重，不自动分摊到 SKU。</p>
        </div>
        {canManage && futureWriteApis ? (
          <Button disabled={editing || saving} onClick={() => setEditing(true)} variant="primary">新增仓库规则</Button>
        ) : null}
      </div>

      {canManage && !futureWriteApis ? (
        <div className="core-page__visibility-impact" role="note">
          <strong>销售配置写入尚未开放</strong>
          <span>当前可查看规则；通过上线验收并开启未来写能力后才能新增或归档。</span>
        </div>
      ) : null}

      {editing ? (
        <div className="core-page__catalog-form">
          <label className="core-page__write-field">
            <span>仓库</span>
            <Select
              ariaLabel="仓库"
              onValueChange={updateWarehouse}
              options={warehouses.map((warehouse) => ({ label: warehouse.name, value: warehouse.id }))}
              placeholder="请选择仓库"
              value={form.warehouseId}
            />
          </label>
          <label className="core-page__write-field">
            <span>导入模板</span>
            <Select ariaLabel="导入模板" onValueChange={updateTemplate} options={templateOptions} value={form.templateType} />
          </label>
          <label className="core-page__write-field">
            <span>销售额字段</span>
            <Select
              ariaLabel="销售额字段"
              onValueChange={(amountField) => setForm((current) => ({ ...current, amountField }))}
              options={(amountFieldsByTemplate[form.templateType] ?? []).map((field) => ({ label: field, value: field }))}
              value={form.amountField}
            />
          </label>
          <label className="core-page__write-field">
            <span>金额粒度</span>
            <Select
              ariaLabel="金额粒度"
              onValueChange={(amountGranularity) => setForm((current) => ({ ...current, amountGranularity: amountGranularity as WarehouseSalesAmountGranularity }))}
              options={[{ label: 'SKU 行金额', value: 'line' }, { label: '包裹金额', value: 'package' }]}
              value={form.amountGranularity}
            />
          </label>
          <label className="core-page__write-field">
            <span>生效日期</span>
            <input aria-label="生效日期" className="ds-input" onChange={(event) => setForm((current) => ({ ...current, effectiveFrom: event.target.value }))} type="date" value={form.effectiveFrom} />
          </label>
          <div className="core-page__catalog-actions">
            <Button loading={saving} loadingLabel="正在保存" onClick={() => void saveRule()} variant="primary">保存仓库规则</Button>
            <Button disabled={saving} onClick={() => setEditing(false)}>取消</Button>
          </div>
        </div>
      ) : null}

      {validationMessage ? <FeedbackNotice tone="warning">{validationMessage}</FeedbackNotice> : null}
      {loading ? (
        <LoadingState label="正在加载仓库销售额字段规则" skeleton={{ rows: 3, variant: 'table' }} />
      ) : error ? (
        <ErrorState description={error} errorCode="WAREHOUSE_SALES_RULES_LOAD_FAILED" />
      ) : (
        <DataTable
          columns={columns}
          density="compact"
          emptyState={{ title: '尚未配置仓库销售额字段规则', description: '新增规则后，自营店铺销售额会按所选字段和金额粒度计算。' }}
          preferenceKey="sales-ops.warehouse-sales-rules"
          rowKey="id"
          rows={rows}
          toolbar={{ densityToggle: true }}
        />
      )}
    </section>
  );
}
