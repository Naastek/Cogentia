import { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import {
  AppShell,
  Button,
  ConfirmDialog,
  DatePicker,
  EmptyState,
  FeedbackNotice,
  FormField,
  Input,
  LoadingState,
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
};

function draftsFromFees(fees: SalesMonthlyStatsFee[]): FeeDraft[] {
  return fees.map((fee) => ({
    key: fee.id,
    label: fee.label,
    amount: fee.amount,
    direction: fee.direction,
    attachments: fee.attachments ?? []
  }));
}

function formatNumberString(value: unknown): string {
  if (value == null) return '0';
  const num = Number(String(value).replace(/,/g, ''));
  if (isNaN(num)) return String(value);
  return num.toLocaleString('zh-CN', { maximumFractionDigits: 6 });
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
            来源文件：{person.sourceFilename} · 共 {person.sheets.length} 个工作表
          </p>
        </div>
        <div className="sales-monthly-stats__person-actions">
          <Button
            aria-label={person.hasRawFile ? `下载 ${person.salespersonName} 的源 XLSX 附件` : `下载 ${person.salespersonName} 的明细 XLSX`}
            loading={exporting}
            loadingLabel="正在下载"
            onClick={() => void handleExport()}
            variant="secondary"
          >
            <Download aria-hidden size={14} style={{ marginRight: 6 }} />
            <span>{person.hasRawFile ? '下载源 XLSX 附件' : '下载明细 XLSX'}</span>
          </Button>
          <Button onClick={onToggle} variant="ghost">
            {expanded ? '收起明细' : `查看明细 (${person.sheets.length})`}
          </Button>
          {canManage && !locked ? (
            <Button
              onClick={() => onDelete(person)}
              variant="ghost"
            >
              删除记录
            </Button>
          ) : null}
        </div>
      </div>

      <div className="sales-monthly-stats__metrics">
        <div className="sales-monthly-stats__metric-item">
          <span>销售数量:</span>
          <strong>{formatNumberString(person.totalQuantity)}</strong>
        </div>
        <div className="sales-monthly-stats__metric-item">
          <span>销售金额:</span>
          <strong>¥{person.grossAmount}</strong>
        </div>
        <div className="sales-monthly-stats__metric-item">
          <span>费用调整:</span>
          <strong>
            {Number(person.feeNetAmount) >= 0
              ? `+¥${person.feeNetAmount}`
              : `-¥${person.feeNetAmount.replace(/^-/, '')}`}
          </strong>
        </div>
        <div className="sales-monthly-stats__metric-item sales-monthly-stats__metric-item--highlight">
          <span>提成计算底数:</span>
          <strong>¥{person.commissionAmount}</strong>
        </div>
      </div>

      {expanded ? (
        <>
          <SalesMonthlyStatsSheetOrder
            emptyDescription="确认导入后会显示各 Sheet 的销售数量与末行金额合计。"
            grossAmount={person.grossAmount}
            preferenceKey={`sales-monthly-stats.sheets.${person.id}`}
            sheets={person.sheets}
            totalQuantity={person.totalQuantity}
          />
          <div className="sales-monthly-stats__fees">
            <SectionHeader description="调整项将直接增减提成底数；可上传发票凭据或截图留底。" headingLevel={3} title="加减费用调整与凭证" />
            {fees.map((fee) => (
              <div className="sales-monthly-stats__fee-row" key={fee.key}>
                <FormField label="费用名称">
                  <Input
                    disabled={!canManage || locked}
                    onChange={(event) => setFees((current) => current.map((item) => item.key === fee.key ? { ...item, label: event.target.value } : item))}
                    placeholder="如：投流费扣除、平台补贴"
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
                onClick={() => setFees((current) => [...current, { key: `draft-${Date.now()}-${current.length + 1}`, label: '', amount: '', direction: 'subtract', attachments: [] }])}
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
        </>
      ) : null}
    </article>
  );
}

export function SalesMonthlyStatsPage() {
  const canManage = usePermission('salesMonthlyStats.manage');
  const [month, setMonth] = useState(monthFromLocation);
  const [data, setData] = useState<SalesMonthlyStatsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  // 需求 2(c): 默认收起明细表格，避免一进来占满版面；支持一键展开/收起
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [reload, setReload] = useState(0);

  // 需求 1(a): 数据删除
  const [personToDelete, setPersonToDelete] = useState<SalesMonthlyStatsPerson | null>(null);
  const [deleting, setDeleting] = useState(false);

  // 需求 2(a): 导入销量附件改为弹窗
  const [importModalOpen, setImportModalOpen] = useState(false);

  // 需求 3: 结算单计算器（临时提成计算，纯内存态，算完即销毁不留存）
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [commissionRates, setCommissionRates] = useState<Record<string, string>>({});

  // 月份切换时，彻底销毁内存中的临时提成试算数据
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

  // 需求 1(a): 执行删除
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

  // 需求 3: 生成含临时提成试算的结算单文案
  const calculatedSettlementCopy = useMemo(() => {
    if (!data) return '';
    const hasAnyRate = Object.values(commissionRates).some((r) => r.trim() !== '');
    if (!hasAnyRate) return data.settlementCopy;

    const lines: string[] = [data.title];
    for (const person of data.people) {
      lines.push('');
      const blockLines = [
        `「${person.salespersonName}」`,
        `总销售额${person.grossAmount}`
      ];
      if (person.fees.length > 0) {
        for (const fee of person.fees) {
          blockLines.push(`${fee.label}${fee.amount}`);
        }
        blockLines.push(`总共计算提成部分${person.commissionAmount}`);
      }
      const rateStr = commissionRates[person.id]?.trim();
      if (rateStr && !isNaN(Number(rateStr))) {
        const rateNum = Number(rateStr);
        const baseNum = Number(person.commissionAmount.replace(/,/g, ''));
        const payout = (baseNum * (rateNum / 100)).toFixed(2);
        blockLines.push(`提成比例: ${rateStr}%`);
        blockLines.push(`预计应发提成: ¥${Number(payout).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
      }
      lines.push(blockLines.join('\n'));
    }
    return lines.join('\n');
  }, [data, commissionRates]);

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
        <PageHeader
          description="按月汇总每位销售附件各工作表的销售数量与销售额，维护加减费用凭据，核算当月销售提成。"
          locked={data?.locked}
          primaryAction={canManage ? { key: 'import', label: '导入销量附件', onClick: () => setImportModalOpen(true) } : undefined}
          secondaryActions={[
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
          title="销售月度统计中心"
        />

        <section className="sales-monthly-stats__panel">
          <div className="sales-monthly-stats__toolbar">
            <FormField label="结算月份">
              <DatePicker ariaLabel="结算月份" mode="month" onValueChange={setMonth} value={month} />
            </FormField>
          </div>
          {data?.locked ? <FeedbackNotice tone="warning">{month} 已月结，本页只读。如需处理差异，请通过月结校正流程追加记录。</FeedbackNotice> : null}
          {!canManage ? <FeedbackNotice tone="info">当前账号可查看销售月度统计，但不能导入附件或维护费用。</FeedbackNotice> : null}
          <div className="sales-monthly-stats__overview-bar">
            <div className="sales-monthly-stats__overview-item">
              <span className="sales-monthly-stats__overview-label">当月销售总额</span>
              <strong className="sales-monthly-stats__overview-value">{data ? `¥${data.summary.grossAmount}` : '—'}</strong>
            </div>
            <div className="sales-monthly-stats__overview-item">
              <span className="sales-monthly-stats__overview-label">销售总数量</span>
              <strong className="sales-monthly-stats__overview-value">{data ? formatNumberString(data.summary.totalQuantity) : '—'}</strong>
            </div>
            <div className="sales-monthly-stats__overview-item">
              <span className="sales-monthly-stats__overview-label">费用调整净额</span>
              <strong className="sales-monthly-stats__overview-value">
                {data
                  ? Number(data.summary.feeNetAmount) >= 0
                    ? `+¥${data.summary.feeNetAmount}`
                    : `-¥${data.summary.feeNetAmount.replace(/^-/, '')}`
                  : '—'}
              </strong>
            </div>
            <div className="sales-monthly-stats__overview-item">
              <span className="sales-monthly-stats__overview-label">统计销售人数</span>
              <strong className="sales-monthly-stats__overview-value">{data ? `${data.summary.personCount} 人` : '—'}</strong>
            </div>
          </div>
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
            description="每人卡片支持展开各 Sheet 数量/金额合计（可一键合并同类项），并可维护加减费用。"
            meta={month}
            title={`${month} 销售明细`}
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
              description="点击右上角「导入销量附件」导入 Excel 表格后，会自动按人汇总各 Sheet 的 H 列数量与 J 列末行金额。"
              title="本月还没有销售统计"
            />
          )}
        </section>

        {/* 需求 3: 结算单计算器（临时提成计算） */}
        <section className="sales-monthly-stats__settlement">
          <SectionHeader
            action={
              <div className="sales-monthly-stats__settlement-actions">
                <Button
                  onClick={() => setCalculatorOpen((v) => !v)}
                  variant="secondary"
                >
                  {calculatorOpen ? '收起提成试算器' : '打开提成试算器 (纯内存)'}
                </Button>
                {calculatorOpen && Object.values(commissionRates).some((r) => r.trim() !== '') ? (
                  <Button
                    disabled={!people.length}
                    onClick={() => void copyText(calculatedSettlementCopy, '含提成试算的结算单已复制。')}
                    variant="primary"
                  >
                    复制含提成结算单
                  </Button>
                ) : (
                  <Button
                    disabled={!people.length}
                    onClick={() => void copyText(data?.settlementCopy ?? '', '基础结算单已复制。')}
                    variant="primary"
                  >
                    复制结算单
                  </Button>
                )}
              </div>
            }
            description="用于快速生成汇报或沟通文案。支持开启纯前端内存提成计算器，算完即销毁，绝不留存后台保障隐私。"
            title="结算单文案"
          />

          {calculatorOpen ? (
            <div className="sales-monthly-stats__calc-section">
              <div className="sales-monthly-stats__calc-header">
                <div>
                  <strong>临时提成比例试算</strong>
                  <div className="sales-monthly-stats__order-hint">
                    设置每个人的提成百分比，实时计算预计提成金额。
                  </div>
                </div>
                <div className="sales-monthly-stats__calc-presets">
                  <Button onClick={() => setAllRates('3')} variant="ghost">设为 3%</Button>
                  <Button onClick={() => setAllRates('5')} variant="ghost">设为 5%</Button>
                  <Button onClick={() => setAllRates('8')} variant="ghost">设为 8%</Button>
                  <Button onClick={() => setCommissionRates({})} variant="ghost">清空销毁数据</Button>
                </div>
              </div>

              <FeedbackNotice tone="info">
                🔒 隐私安全保障：本计算器为一次性纯前端内存试算，所有比例与计算结果只存在于当前浏览器标签页内存中，离开或刷新页面立即彻底销毁，绝不发送到后端数据库或本地存储，杜绝薪资数据泄露隐患。
              </FeedbackNotice>

              <div className="sales-monthly-stats__calc-grid">
                {people.map((person) => {
                  const rateStr = commissionRates[person.id] ?? '';
                  const rateNum = Number(rateStr);
                  const baseNum = Number(person.commissionAmount.replace(/,/g, ''));
                  const payout = !isNaN(rateNum) && rateStr.trim() !== ''
                    ? (baseNum * (rateNum / 100)).toFixed(2)
                    : null;

                  return (
                    <div className="sales-monthly-stats__calc-row" key={person.id}>
                      <span className="sales-monthly-stats__calc-person">「{person.salespersonName}」</span>
                      <span className="sales-monthly-stats__calc-base">
                        提成底数: ¥{person.commissionAmount}
                      </span>
                      <FormField label="提成比例 (%)">
                        <Input
                          inputMode="decimal"
                          onChange={(e) => {
                            const val = e.target.value;
                            setCommissionRates((cur) => ({ ...cur, [person.id]: val }));
                          }}
                          placeholder="例如: 5"
                          value={rateStr}
                        />
                      </FormField>
                      <span className="sales-monthly-stats__calc-payout">
                        {payout !== null
                          ? `预计提成: ¥${Number(payout).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                          : '—'}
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

        {/* 需求 1(a): 数据删除确认弹窗 */}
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

        {/* 需求 2(a): 导入弹窗 */}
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
