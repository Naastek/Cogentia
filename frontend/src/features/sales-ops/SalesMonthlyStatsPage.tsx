import { sumSourceAmounts, netAmount, emptySettlementRow } from '../../business-components/sales-approval/settlement';
import { SalesApprovalDrawer } from '../../business-components/sales-approval/SalesApprovalDrawer';
import { useEffect, useMemo, useState } from 'react';
import {
  AppShell,
  Button,
  ConfirmDialog,
  DatePicker,
  DropdownMenu,
  EmptyState,
  FeedbackNotice,
  ContextNote,
  FormField,
  Input,
  KpiCard,
  KpiGroup,
  LoadingState,
  MoneyText,
  QuantityText,
  formatMoneyAmount,
  OperationNotification,
  PageHeader,
  SectionHeader,
  SegmentedControl,
  notification
} from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  deleteSalesMonthlyStatsPerson,
  listSalesMonthlyStats,
  saveSalesMonthlyStatsFees,
  type SalesMonthlyStatsFee,
  type SalesMonthlyStatsFeeAttachment,
  type SalesMonthlyStatsOverview,
  type SalesMonthlyStatsPerson
} from '../../api/services/salesMonthlyStats';
import { appNavCenters } from '../../app/routes';
import { usePermission } from '@lib/permission';
import { SalesMonthlyStatsSheetOrder } from './SalesMonthlyStatsSheets';
import { SalesMonthlyStatsImportModal } from './SalesMonthlyStatsImportModal';
import { FeeAttachmentUploader } from './FeeAttachmentUploader';
import { downloadPersonMonthlyStatsFile, exportMonthOverviewXlsx } from './salesMonthlyStatsExport';
import './SalesMonthlyStatsPage.css';

function currentMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthFromLocation() {
  const month = new URLSearchParams(window.location.search).get('month');
  return month && /^\d{4}-\d{2}$/.test(month) ? month : currentMonth();
}

type FeeDraft = {
  key: string;
  label: string;
  amount: string;
  direction: 'add' | 'subtract';
  attachments: SalesMonthlyStatsFeeAttachment[];
  note: string;
};

function draftsFromFees(fees: SalesMonthlyStatsFee[]): FeeDraft[] {
  return fees.map((fee) => ({
    key: fee.id,
    label: fee.label,
    amount: fee.amount,
    direction: fee.direction,
    note: fee.note,
    attachments: fee.attachments ?? []
  }));
}

function metricNumber(value: string | number | null | undefined): number | null {
  if (value == null || String(value).trim() === '') return null;
  const number = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(number) ? number : null;
}

function commissionTrial(rawRate: string, base: string) {
  const normalized = rawRate.trim().replace(/[%％]$/, '').trim();
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return null;
  const rate = Number(normalized);
  const amount = metricNumber(base);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100 || amount == null) return null;
  // Decimal integer arithmetic keeps half-cent rounding correct (100.5 × 1% = 1.01).
  const baseText = base.trim().replace(/,/g, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(baseText)) return null;
  const [baseWhole, baseFraction = ''] = baseText.replace(/^-/, '').split('.');
  const [rateWhole, rateFraction = ''] = normalized.split('.');
  const numerator = BigInt(`${baseWhole}${baseFraction}`) * BigInt(`${rateWhole || '0'}${rateFraction}`);
  const denominator = 10n ** BigInt(baseFraction.length + rateFraction.length);
  const cents = (numerator * 2n + denominator) / (denominator * 2n);
  const payout = `${baseText.startsWith('-') ? '-' : ''}${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
  return { rate, payout };
}

function PersonCard({
  person,
  canManage,
  locked,
  expanded,
  onToggle,
  onDelete,
  onSaved,
  onError
}: {
  person: SalesMonthlyStatsPerson;
  canManage: boolean;
  locked: boolean;
  expanded: boolean;
  onToggle: () => void;
  onDelete: (person: SalesMonthlyStatsPerson) => void;
  onSaved: (overview: SalesMonthlyStatsOverview) => void;
  onError: (message: string) => void;
}) {
  const [fees, setFees] = useState<FeeDraft[]>(() => draftsFromFees(person.fees));
  const [feesOpen, setFeesOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setFees(draftsFromFees(person.fees));
  }, [person.fees]);

  async function saveFees() {
    setSaving(true);
    try {
      const result = await saveSalesMonthlyStatsFees(person.id, fees.map((fee) => ({
        label: fee.label,
        amount: fee.amount,
        direction: fee.direction,
        note: fee.note,
        attachments: fee.attachments
      })));
      onSaved(result.data);
    } catch (error) {
      onError(getApiErrorMessage(error, '保存费用失败。'));
    } finally {
      setSaving(false);
    }
  }

  async function handleExport() {
    setExporting(true);
    try {
      const result = await downloadPersonMonthlyStatsFile(person, person.settlementMonth);
      if (result.sourceRetained) {
        notification.success(`已成功下载原始上传附件「${result.filename}」`);
      } else {
        notification.info(`该记录未归档原始上传文件（历史导入数据），已为您导出销售明细表格。`);
      }
    } catch (err) {
      console.error('下载 XLSX 失败:', err);
      onError('下载文件失败，请重试。');
    } finally {
      setExporting(false);
    }
  }

  return (
    <article className="sales-monthly-stats__person">
      <div className="sales-monthly-stats__person-head">
        <div>
          <h3>{person.salespersonName}</h3>
          <p>
            {person.sourceFilename}
          </p>
        </div>
        <div className="sales-monthly-stats__person-actions">
          <Button onClick={onToggle} variant="ghost">
            {expanded ? '收起明细' : `明细 (${person.sheets.length})`}
          </Button>
          <Button aria-expanded={feesOpen} onClick={() => setFeesOpen((value) => !value)} variant="secondary">
            {feesOpen ? '收起费用' : '投流与费用'}
          </Button>
          <DropdownMenu
            ariaLabel={`${person.salespersonName}更多操作`}
            onOpenChange={setMoreOpen}
            open={moreOpen}
            placement="bottom-end"
            trigger={<Button aria-label={`${person.salespersonName}更多操作`} variant="ghost">更多</Button>}
          >
            <button
              disabled={exporting}
              onClick={() => { setMoreOpen(false); void handleExport(); }}
              role="menuitem"
              type="button"
            >
              {person.hasRawFile ? '下载原始附件' : '下载明细表格'}
            </button>
            {canManage && !locked ? (
              <button onClick={() => { setMoreOpen(false); onDelete(person); }} role="menuitem" type="button">
                删除记录
              </button>
            ) : null}
          </DropdownMenu>
        </div>
      </div>

      <dl className="sales-monthly-stats__person-metrics">
        <div><dt>销售金额</dt><dd><MoneyText value={person.grossAmount} /></dd></div>
        <div><dt>销售数量</dt><dd><QuantityText maximumFractionDigits={6} value={metricNumber(person.totalQuantity)} /></dd></div>
        <div><dt>费用调整</dt><dd><MoneyText signed value={person.feeNetAmount} /></dd></div>
        <div><dt>提成底数</dt><dd><MoneyText value={person.commissionAmount} /></dd></div>
      </dl>

      {expanded ? (
        <SalesMonthlyStatsSheetOrder
          emptyDescription="确认导入后会显示各来源工作表的销售汇总。"
          grossAmount={person.grossAmount}
          preferenceKey={`sales-monthly-stats.sheets.${person.id}`}
          sheets={person.sheets}
          totalQuantity={person.totalQuantity}
        />
      ) : null}
      {feesOpen ? (
        <div className="sales-monthly-stats__fees">
          <SectionHeader description="投流费选“减”，补贴选“加”；保存后更新提成底数。" headingLevel={3} title="费用调整" />
          {fees.length === 0 ? <ContextNote>暂无费用，添加后保存。</ContextNote> : null}
          {fees.map((fee) => (
            <div className="sales-monthly-stats__fee-row" key={fee.key}>
              <FormField label="费用名称">
                <Input
                  disabled={!canManage || locked}
                  onChange={(event) => setFees((current) => current.map((item) => item.key === fee.key ? { ...item, label: event.target.value } : item))}
                  placeholder="如：抖音投流费、拼多多补贴"
                  value={fee.label}
                />
              </FormField>
              <FormField label="金额">
                <Input
                  disabled={!canManage || locked}
                  inputMode="decimal"
                  onChange={(event) => setFees((current) => current.map((item) => item.key === fee.key ? { ...item, amount: event.target.value } : item))}
                  value={fee.amount}
                />
              </FormField>
              <FormField label="方向">
                <SegmentedControl
                  ariaLabel={`${fee.label || '费用'}方向`}
                  disabled={!canManage || locked}
                  onValueChange={(value) => setFees((current) => current.map((item) => item.key === fee.key ? { ...item, direction: value as FeeDraft['direction'] } : item))}
                  options={[{ value: 'subtract', label: '减' }, { value: 'add', label: '加' }]}
                  value={fee.direction}
                />
              </FormField>
              <FormField label="凭证图片">
                <FeeAttachmentUploader
                  attachments={fee.attachments}
                  disabled={!canManage || locked}
                  onChange={(newAttachments) =>
                    setFees((current) =>
                      current.map((item) =>
                        item.key === fee.key ? { ...item, attachments: newAttachments } : item
                      )
                    )
                  }
                />
              </FormField>
              <Button
                disabled={!canManage || locked}
                onClick={() => setFees((current) => current.filter((item) => item.key !== fee.key))}
                variant="ghost"
              >
                删除
              </Button>
            </div>
          ))}
          <div className="sales-monthly-stats__actions">
            <Button
              disabled={!canManage || locked}
              onClick={() => setFees((current) => [...current, { key: `draft-${Date.now()}-${current.length + 1}`, label: '', amount: '', direction: 'subtract', attachments: [], note: '' }])}
            >
              添加费用
            </Button>
            <Button
              disabled={!canManage || locked}
              loading={saving}
              loadingLabel="正在保存"
              onClick={() => void saveFees()}
              variant="primary"
            >
              保存费用
            </Button>
          </div>
        </div>
      ) : null}
    </article>
  );
}

export function SalesMonthlyStatsPage() {
  const canViewSalesApproval = usePermission('salesApproval.view');
  const [salesApprovalOpen, setSalesApprovalOpen] = useState(false);
  const canManage = usePermission('salesMonthlyStats.manage');
  const [month, setMonth] = useState(monthFromLocation);
  const [data, setData] = useState<SalesMonthlyStatsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [reload, setReload] = useState(0);

  const [personToDelete, setPersonToDelete] = useState<SalesMonthlyStatsPerson | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [importModalOpen, setImportModalOpen] = useState(false);

  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [commissionRates, setCommissionRates] = useState<Record<string, string>>({});

  useEffect(() => {
    setCommissionRates({});
  }, [month]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    listSalesMonthlyStats(month)
      .then((response) => {
        if (!active) return;
        setData(response.data);
        setMessage(null);
      })
      .catch((error) => active && setMessage(getApiErrorMessage(error, '销售月度统计加载失败。')))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [month, reload]);

  const people = useMemo(() => data?.people ?? [], [data?.people]);

  const allExpanded = useMemo(() => {
    return people.length > 0 && people.every((p) => expanded[p.id] === true);
  }, [people, expanded]);

  function toggleAllExpanded() {
    const nextVal = !allExpanded;
    const next: Record<string, boolean> = {};
    for (const p of people) {
      next[p.id] = nextVal;
    }
    setExpanded(next);
  }

  async function confirmDeletePerson() {
    if (!personToDelete) return;
    setDeleting(true);
    try {
      const response = await deleteSalesMonthlyStatsPerson(personToDelete.id);
      setData(response.data);
      setMessage(`已成功删除【${personToDelete.salespersonName}】的月度统计。`);
      setPersonToDelete(null);
    } catch (error) {
      setMessage(getApiErrorMessage(error, '删除失败。'));
    } finally {
      setDeleting(false);
    }
  }

  const calculatedSettlementCopy = useMemo(() => {
    if (!data) return '';
    const hasAnyRate = data.people.some((person) => (commissionRates[person.id] ?? '').trim() !== '');
    if (!hasAnyRate) return data.settlementCopy;

    const blocks = data.people.map((person) => {
      const trial = commissionTrial(commissionRates[person.id] ?? '', person.commissionAmount);
      const lines = [person.settlementBlock];
      if (trial) {
        lines.push(`提成比例: ${trial.rate}%`);
        lines.push(`预计应发提成: ${formatMoneyAmount(trial.payout)}`);
      }
      return lines.join('\n');
    });
    return [data.title, ...blocks].join('\n\n');
  }, [data, commissionRates]);

  const approvalRows = useMemo(() => people.map(person => {
    const amount = (value: string) => formatMoneyAmount(value).replace(/[¥,]/g, '');
    const row = emptySettlementRow(month, person.salespersonName);
    row.settlement = {...row.settlement!, grossAmount: amount(person.grossAmount), addAmount: sumSourceAmounts(person.fees.filter(fee => fee.direction === 'add').map(fee => fee.amount)), deductAmount: sumSourceAmounts(person.fees.filter(fee => fee.direction === 'subtract').map(fee => fee.amount))};
    row.salesAmount = netAmount(row);
    row.commissionAmount = commissionTrial(commissionRates[person.id] ?? '', person.commissionAmount)?.payout ?? '';
    return row;
  }), [people, month, commissionRates]);

  const hasAnyRate = people.some((person) => (commissionRates[person.id] ?? '').trim() !== '');
  const hasInvalidRate = people.some((person) => {
    const raw = commissionRates[person.id] ?? '';
    return raw.trim() !== '' && commissionTrial(raw, person.commissionAmount) == null;
  });

  async function copyText(text: string, successHint: string) {
    if (!text) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(text);
      setMessage(successHint);
    } catch {
      setMessage('复制失败，请手动选中文案。');
    }
  }

  function setAllRates(rate: string) {
    const next: Record<string, string> = {};
    for (const p of people) {
      next[p.id] = rate;
    }
    setCommissionRates(next);
  }

  return (
    <AppShell activeCenter="sales" activePage="sales-monthly-stats" navModel={appNavCenters}>
      <div className="sales-monthly-stats">
        {canViewSalesApproval && salesApprovalOpen ? <SalesApprovalDrawer open onClose={() => setSalesApprovalOpen(false)} month={month} initialRows={approvalRows} referenceBases={people.map(person => ({name:person.salespersonName,month,amount:formatMoneyAmount(person.commissionAmount).replace(/[¥,]/g, '')}))} sourceFiles={people.filter(person => person.hasRawFile).map(person => ({ personId: person.id, filename: `${month}_${person.salespersonName}_${person.id}_${person.sourceFilename}` }))} /> : null}
        <PageHeader
          description="按月查看销售、费用和提成，提交销售审批。"
          locked={data?.locked}
          primaryAction={canManage ? { key: 'import', label: '导入销量附件', onClick: () => setImportModalOpen(true) } : undefined}
          secondaryActions={[
            ...(canViewSalesApproval ? [{ key: 'sales-approval', label: '商务销售审批', onClick: () => setSalesApprovalOpen(true) }] : []),
            {
              key: 'export',
              label: '导出全月汇总 (XLSX)',
              disabled: !people.length,
              onClick: () => {
                if (data) void exportMonthOverviewXlsx(data);
              }
            },
            { key: 'refresh', label: '刷新', onClick: () => setReload((value) => value + 1) }
          ]}
          title="销售业绩统计与流程"
        />

        <section className="sales-monthly-stats__panel">
          <div className="sales-monthly-stats__toolbar">
            <FormField label="结算月份">
              <DatePicker ariaLabel="结算月份" mode="month" onValueChange={setMonth} value={month} />
            </FormField>
          </div>
          {data?.locked ? <FeedbackNotice tone="warning">{month} 已月结，本页只读。如需处理差异，请通过月结校正流程追加记录。</FeedbackNotice> : null}
          {!canManage ? <ContextNote>当前账号可查看销售月度统计，但不能导入附件或维护费用。</ContextNote> : null}
          <KpiGroup variant="compact">
            <KpiCard title="当月销售总额" value={data?.summary.grossAmount == null ? null : formatMoneyAmount(data.summary.grossAmount)} />
            <KpiCard format="quantity" maximumFractionDigits={6} title="销售总数量" value={metricNumber(data?.summary.totalQuantity)} />
            <KpiCard title="费用调整净额" value={data?.summary.feeNetAmount == null ? null : `${metricNumber(data.summary.feeNetAmount)! > 0 ? '+' : ''}${formatMoneyAmount(data.summary.feeNetAmount)}`} />
            <KpiCard format="quantity" title="统计销售人数" unit="人" value={data?.summary.personCount ?? null} />
          </KpiGroup>
        </section>

        <section className="sales-monthly-stats__panel">
          <SectionHeader
            action={
              people.length > 0 ? (
                <Button onClick={toggleAllExpanded} variant="ghost">
                  {allExpanded ? '全部收起' : '全部展开'}
                </Button>
              ) : undefined
            }

            title="销售明细"
          />

          {loading ? (
            <LoadingState label="正在加载销售月度统计..." skeleton={{ rows: 6, variant: 'table' }} />
          ) : people.length ? (
            <div className="sales-monthly-stats__people">
              {people.map((person) => (
                <PersonCard
                  canManage={canManage}
                  expanded={expanded[person.id] === true}
                  key={person.id}
                  locked={Boolean(data?.locked)}
                  onDelete={(p) => setPersonToDelete(p)}
                  onError={setMessage}
                  onSaved={(overview) => setData(overview)}
                  onToggle={() => setExpanded((current) => ({ ...current, [person.id]: current[person.id] !== true }))}
                  person={person}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              description="导入销量附件后生成按销售人员汇总的月度统计。"
              title="本月还没有销售统计"
            />
          )}
        </section>

        <section className="sales-monthly-stats__settlement">
          <SectionHeader
            action={
              <div className="sales-monthly-stats__settlement-actions">
                <Button
                  onClick={() => setCalculatorOpen((v) => !v)}
                  variant="secondary"
                >
                  {calculatorOpen ? '收起试算' : '提成试算'}
                </Button>
                <Button
                  disabled={!people.length || hasInvalidRate}
                  onClick={() => void copyText(calculatedSettlementCopy, hasAnyRate ? '含提成试算的结算单已复制。' : '基础结算单已复制。')}
                  variant="primary"
                >
                  复制结算单
                </Button>
              </div>
            }
            description="试算按费用调整后的底数计算，可带入审批后核对提交。"
            title="结算单"
          />

          {hasInvalidRate && !calculatorOpen ? <FeedbackNotice tone="warning">提成比例无效，请展开试算器修正后再复制结算单。</FeedbackNotice> : null}
          {calculatorOpen ? (
            <div className="sales-monthly-stats__calc-section">
              <div className="sales-monthly-stats__calc-header">
                <span className="sales-monthly-stats__order-hint">仅本页试算，刷新后清空。</span>
                <div className="sales-monthly-stats__calc-presets">
                  <Button onClick={() => setAllRates('3')} variant="ghost">设为 3%</Button>
                  <Button onClick={() => setAllRates('5')} variant="ghost">设为 5%</Button>
                  <Button onClick={() => setAllRates('8')} variant="ghost">设为 8%</Button>
                  <Button onClick={() => setCommissionRates({})} variant="ghost">清空试算</Button>
                </div>
              </div>


              <div className="sales-monthly-stats__calc-grid">
                {people.map((person) => {
                  const rateStr = commissionRates[person.id] ?? '';
                  const trial = commissionTrial(rateStr, person.commissionAmount);

                  return (
                    <div className="sales-monthly-stats__calc-row" key={person.id}>
                      <span className="sales-monthly-stats__calc-person">{person.salespersonName}</span>
                      <span className="sales-monthly-stats__calc-base">
                        提成底数: <MoneyText value={person.commissionAmount} />
                      </span>
                      <FormField error={rateStr.trim() !== '' && !trial ? '请输入 0–100 的比例，可带 %。' : undefined} label="提成比例 (%)">
                        <Input
                          inputMode="decimal"
                          onChange={(e) => {
                            const val = e.target.value;
                            setCommissionRates((cur) => ({ ...cur, [person.id]: val }));
                          }}
                          aria-label={`${person.salespersonName}提成比例`}
                          placeholder="例如：2 或 2%"
                          value={rateStr}
                        />
                      </FormField>
                      <span className="sales-monthly-stats__calc-payout">
                        {trial ? <>预计提成: <MoneyText value={trial.payout} /></> : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <pre className="sales-monthly-stats__settlement-copy">
            {calculatedSettlementCopy || '选择月份后生成结算单。'}
          </pre>
        </section>

        <ConfirmDialog
          cancelDisabled={deleting}
          confirmText="确认删除"
          description={`确定要删除【${personToDelete?.salespersonName}】在 ${month} 的销售月度统计记录吗？删除后该人导入的所有工作表明细和已维护的加减费用将一并移除，无法撤销。`}
          loading={deleting}
          onCancel={() => setPersonToDelete(null)}
          onConfirm={() => void confirmDeletePerson()}
          open={Boolean(personToDelete)}
          risk="danger"
          title={`删除【${personToDelete?.salespersonName}】月度统计`}
        />

        <SalesMonthlyStatsImportModal
          month={month}
          onOpenChange={setImportModalOpen}
          onSuccess={(overview) => setData(overview)}
          open={importModalOpen}
        />

        <OperationNotification message={message} tone={message?.includes('失败') ? 'error' : 'success'} />
      </div>
    </AppShell>
  );
}
