import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell, Button, DataTable, ErrorState, FormField, LoadingState, NoPermissionState, OperationButton, PageHeader, StatusBadge, useReducedMotion } from '@ds';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import type { Column, SortState } from '@ds/components';
import { usePermission } from '@lib/permission';
import { apiGet, apiPatch, apiPost } from '../../api/client';
import type { ApiResponse } from '../../api/types';
import { appNavCenters } from '../../app/routes';
import './SalesOwnerRulesPage.css';

const requiredPermission = 'sales.rule.manage';

export interface SalesOwnerRule extends Record<string, unknown> {
  enabled: boolean;
  id: string;
  keyword: string;
  ownerUser: string;
  platform: string;
  priority: number;
  salesUnitCode: string;
  shop: string;
}

interface SalesOwnerRuleInput extends Record<string, unknown> {
  enabled: boolean;
  keyword: string;
  ownerUser: string;
  platform: string;
  priority: number;
  salesUnitCode: string;
  shop: string;
}

interface SalesOwnerRuleRow extends SalesOwnerRule {
  actions: string;
  enabledLabel: string;
}

type RuleFormState = {
  enabled: boolean;
  keyword: string;
  ownerUser: string;
  platform: string;
  priority: string;
  salesUnitCode: string;
  shop: string;
};

function emptyForm(): RuleFormState {
  return {
    enabled: true,
    keyword: '',
    ownerUser: '',
    platform: '',
    priority: '0',
    salesUnitCode: '',
    shop: ''
  };
}

function safeText(value: unknown) {
  const text = String(value ?? '').trim();
  return text || '—';
}

function normalizePriority(value: unknown) {
  const priority = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(priority) ? priority : 0;
}

function normalizeRule(rule: Partial<SalesOwnerRule>): SalesOwnerRule {
  return {
    enabled: Boolean(rule.enabled),
    id: String(rule.id ?? ''),
    keyword: String(rule.keyword ?? ''),
    ownerUser: String(rule.ownerUser ?? ''),
    platform: String(rule.platform ?? ''),
    priority: normalizePriority(rule.priority),
    salesUnitCode: String(rule.salesUnitCode ?? ''),
    shop: String(rule.shop ?? '')
  };
}

function toRows(rules: SalesOwnerRule[]): SalesOwnerRuleRow[] {
  return rules.map((rule) => ({
    ...rule,
    actions: '',
    enabledLabel: rule.enabled ? '启用' : '停用'
  }));
}

function listSalesOwnerRules(): Promise<ApiResponse<SalesOwnerRule[]>> {
  return apiGet('/sales-owner-rules');
}

function createSalesOwnerRule(input: SalesOwnerRuleInput): Promise<ApiResponse<SalesOwnerRule>> {
  return apiPost('/sales-owner-rules', input);
}

function updateSalesOwnerRule(ruleId: string, input: Partial<SalesOwnerRuleInput>): Promise<ApiResponse<SalesOwnerRule>> {
  return apiPatch(`/sales-owner-rules/${encodeURIComponent(ruleId)}`, input);
}

function SalesOwnerRulesShell({ children }: { children: React.ReactNode }) {
  return (
    <AppShell activeCenter="sales" activePage="sales-owner-rules" navModel={appNavCenters}>
      {children}
    </AppShell>
  );
}

function PanelHeader({ title, description }: { description?: string; title: string }) {
  return (
    <div className="sales-owner-rules__section-header">
      <div>
        <h2>{title}</h2>
        {description ? <p>{description}</p> : null}
      </div>
    </div>
  );
}

function buildInput(form: RuleFormState): SalesOwnerRuleInput | null {
  const priority = Number(form.priority);
  if (!Number.isInteger(priority) || priority < 0) {
    return null;
  }

  const input = {
    enabled: form.enabled,
    keyword: form.keyword.trim(),
    ownerUser: form.ownerUser.trim(),
    platform: form.platform.trim(),
    priority,
    salesUnitCode: form.salesUnitCode.trim(),
    shop: form.shop.trim()
  };

  if (!input.ownerUser) {
    return null;
  }

  return input;
}

type RuleFormErrors = Partial<Record<keyof Pick<RuleFormState, 'ownerUser' | 'priority'>, string>>;

function validateRuleForm(form: RuleFormState): RuleFormErrors {
  const errors: RuleFormErrors = {};
  const priority = Number(form.priority);
  if (!Number.isInteger(priority) || priority < 0) {
    errors.priority = '优先级必须是非负整数。';
  }
  if (!form.ownerUser.trim()) {
    errors.ownerUser = '负责人为必填项。';
  }
  return errors;
}

export function SalesOwnerRulesPage() {
  const canManageRules = usePermission(requiredPermission);
  const reducedMotion = useReducedMotion();
  const createPanelRef = useRef<HTMLElement | null>(null);
  const [rules, setRules] = useState<SalesOwnerRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<RuleFormState>(() => emptyForm());
  const [formErrors, setFormErrors] = useState<RuleFormErrors>({});
  const priorityInputRef = useRef<HTMLInputElement | null>(null);
  const ownerInputRef = useRef<HTMLInputElement | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [sort, setSort] = useState<SortState>({ field: 'priority', direction: 'desc' });

  useEffect(() => {
    if (!canManageRules) {
      setLoading(false);
      return undefined;
    }

    let active = true;
    setLoading(true);
    setError(null);
    void listSalesOwnerRules()
      .then((response) => {
        if (!active) {
          return;
        }
        setRules(response.data.map(normalizeRule));
        setLoading(false);
      })
      .catch((loadError: unknown) => {
        if (!active) {
          return;
        }
        setRules([]);
        setError(getApiErrorMessage(loadError, '销售负责人规则加载失败，请稍后重试。'));
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [canManageRules, reloadToken]);

  const rows = useMemo(() => toRows(rules), [rules]);
  const enabledCount = rules.filter((rule) => rule.enabled).length;
  const disabledCount = rules.length - enabledCount;

  function updateFormField<K extends keyof RuleFormState>(key: K, value: RuleFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    if (key === 'priority' || key === 'ownerUser') {
      setFormErrors((current) => ({ ...current, [key]: undefined }));
    }
  }

  async function submitRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationErrors = validateRuleForm(form);
    if (Object.keys(validationErrors).length > 0) {
      setFormErrors(validationErrors);
      if (validationErrors.priority) {
        priorityInputRef.current?.focus();
      } else {
        ownerInputRef.current?.focus();
      }
      return;
    }
    const input = buildInput(form);
    if (!input) {
      notifyApiError(new Error('规则内容校验失败，请检查输入。'), '规则内容校验失败，请检查输入。', { dedupeKey: 'sales-owner-rule-validation' });
      return;
    }

    const operation = beginAppOperation('正在新增销售负责人规则…', { dedupeKey: 'sales-owner-rule-create' });
    setSaving(true);
    setFormErrors({});
    try {
      const response = await createSalesOwnerRule(input);
      const created = normalizeRule(response.data);
      setRules((current) => [created, ...current.filter((rule) => rule.id !== created.id)]);
      setForm(emptyForm());
      operation.update({ message: '销售负责人规则已新增。', tone: 'success' });
    } catch (createError) {
      operation.dismiss();
      notifyApiError(createError, '新增规则失败', { dedupeKey: 'sales-owner-rule-create' });
    } finally {
      setSaving(false);
    }
  }

  async function toggleRule(row: SalesOwnerRule) {
    const nextEnabled = !row.enabled;
    const operation = beginAppOperation(`正在${nextEnabled ? '启用' : '停用'}销售负责人规则…`, { dedupeKey: `sales-owner-rule-toggle-${row.id}` });
    setTogglingId(row.id);
    try {
      const response = await updateSalesOwnerRule(row.id, { enabled: nextEnabled });
      const updated = normalizeRule(response.data);
      setRules((current) => current.map((rule) => (rule.id === row.id ? updated : rule)));
      operation.update({ message: `规则 ${safeText(row.id)} 已${nextEnabled ? '启用' : '停用'}。`, tone: 'success' });
    } catch (toggleError) {
      operation.dismiss();
      notifyApiError(toggleError, '更新规则状态失败', { dedupeKey: `sales-owner-rule-toggle-${row.id}` });
    } finally {
      setTogglingId(null);
    }
  }

  const columns: Array<Column<SalesOwnerRuleRow>> = [
    { key: 'platform', title: '平台', width: 120, sortable: true, render: (row) => safeText(row.platform) },
    { key: 'shop', title: '店铺', width: 160, sortable: true, render: (row) => safeText(row.shop) },
    { key: 'salesUnitCode', title: '销售单元', width: 160, sortable: true, render: (row) => safeText(row.salesUnitCode) },
    { key: 'keyword', title: '关键词', width: 180, sortable: true, render: (row) => safeText(row.keyword) },
    { key: 'priority', title: '优先级', align: 'right', width: 104, sortable: true, render: (row) => row.priority },
    { key: 'ownerUser', title: '负责人', width: 180, sortable: true, render: (row) => safeText(row.ownerUser) },
    {
      key: 'enabledLabel',
      title: '启用状态',
      width: 104,
      sortable: true,
      render: (row) => <StatusBadge status={row.enabledLabel} size="sm" />
    },
    {
      key: 'actions',
      reorderable: false,
      title: '操作',
      width: 132,
      render: (row) => (
        <OperationButton
          ariaLabel={`${row.enabled ? '停用' : '启用'}规则 ${safeText(row.id)}`}
          disabled={togglingId === row.id}
          kind={row.enabled ? 'disable' : 'enable'}
          label={row.enabled ? '停用' : '启用'}
          loading={togglingId === row.id}
          loadingLabel="处理中"
          onClick={() => void toggleRule(row)}
        />
      )
    }
  ];

  if (!canManageRules) {
    return (
      <SalesOwnerRulesShell>
        <NoPermissionState description="当前角色不能管理销售负责人规则" requiredPermission={requiredPermission} />
      </SalesOwnerRulesShell>
    );
  }

  if (loading) {
    return (
      <SalesOwnerRulesShell>
        <div className="sales-owner-rules">
          <LoadingState label="正在加载销售负责人规则" skeleton={{ rows: 2, variant: 'detail' }} />
          <LoadingState label="正在加载规则列表" skeleton={{ rows: 8, variant: 'table' }} />
        </div>
      </SalesOwnerRulesShell>
    );
  }

  if (error) {
    return (
      <SalesOwnerRulesShell>
        <ErrorState description={error} errorCode="SALES_OWNER_RULES_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} />
      </SalesOwnerRulesShell>
    );
  }

  return (
    <SalesOwnerRulesShell>
      <div className="sales-owner-rules">
        <PageHeader
          description="配置平台、店铺、销售单元和关键词到销售负责人的归属规则；后端权限 sales.rule.manage 是写入边界。"
          meta={
            <div className="sales-owner-rules__meta-row">
              <span className="ds-chip">全部 {rules.length}</span>
              <span className="ds-chip">启用 {enabledCount}</span>
              <span className="ds-chip">停用 {disabledCount}</span>
            </div>
          }
          secondaryActions={[
            {
              key: 'refresh',
              label: '刷新',
              onClick: () => setReloadToken((value) => value + 1)
            },
            {
              key: 'create-anchor',
              label: '填写新规则',
              onClick: () => createPanelRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' }),
              variant: 'primary'
            }
          ]}
          status={enabledCount > 0 ? '启用' : '待维护'}
          title="销售负责人规则"
        />

        <section className="sales-owner-rules__panel" ref={createPanelRef}>
          <PanelHeader description="规则越具体、优先级越高，越适合放在前面。保存后立即使用后端创建接口。" title="新增规则" />
          <form className="sales-owner-rules__form" noValidate onSubmit={(event) => void submitRule(event)}>
            <label className="sales-owner-rules__field">
              <span>规则平台</span>
              <input className="ds-input" onChange={(event) => updateFormField('platform', event.target.value)} value={form.platform} />
            </label>
            <label className="sales-owner-rules__field">
              <span>规则店铺</span>
              <input className="ds-input" onChange={(event) => updateFormField('shop', event.target.value)} value={form.shop} />
            </label>
            <label className="sales-owner-rules__field">
              <span>销售单元编码</span>
              <input className="ds-input" onChange={(event) => updateFormField('salesUnitCode', event.target.value)} value={form.salesUnitCode} />
            </label>
            <label className="sales-owner-rules__field">
              <span>匹配关键词</span>
              <input className="ds-input" onChange={(event) => updateFormField('keyword', event.target.value)} value={form.keyword} />
            </label>
            <FormField className="sales-owner-rules__field" error={formErrors.priority} htmlFor="sales-owner-rule-priority" label="优先级">
              <input
                className="ds-input"
                id="sales-owner-rule-priority"
                inputMode="numeric"
                min="0"
                onChange={(event) => updateFormField('priority', event.target.value)}
                ref={priorityInputRef}
                step="1"
                type="number"
                value={form.priority}
              />
            </FormField>
            <FormField className="sales-owner-rules__field" error={formErrors.ownerUser} htmlFor="sales-owner-rule-owner" label="负责人">
              <input
                className="ds-input"
                id="sales-owner-rule-owner"
                onChange={(event) => updateFormField('ownerUser', event.target.value)}
                ref={ownerInputRef}
                value={form.ownerUser}
              />
            </FormField>
            <label className="sales-owner-rules__checkbox">
              <input checked={form.enabled} onChange={(event) => updateFormField('enabled', event.target.checked)} type="checkbox" />
              <span>默认启用</span>
            </label>
            <div className="sales-owner-rules__form-actions">
              <Button loading={saving} loadingLabel="正在保存" type="submit" variant="primary">新增规则</Button>
            </div>
          </form>
        </section>

        <section className="sales-owner-rules__panel">
          <PanelHeader description="列表来自 GET /api/sales-owner-rules；状态按钮只 PATCH enabled 字段。" title="规则列表" />
          <DataTable<SalesOwnerRuleRow>
            columns={columns}
            density="compact"
            emptyState={{ title: '暂无销售负责人规则', description: '新增后会显示在当前列表中。' }}
            onSortChange={setSort}
            preferenceKey="sales-owner-rules.main"
            quickSearch
            rowKey="id"
            rows={rows}
            sort={sort}
            toolbar={{ densityToggle: true, columnToggle: true }}
          />
        </section>
      </div>
    </SalesOwnerRulesShell>
  );
}
