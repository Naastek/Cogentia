import { useEffect, useMemo, useState } from 'react';
import {
  AppShell,
  Button,
  DatePicker,
  EmptyState,
  FeedbackNotice,
  FormField,
  Input,
  KpiCard,
  LoadingState,
  OperationNotification,
  PageHeader,
  SectionHeader,
  SegmentedControl
} from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  listSalesMonthlyStats,
  saveSalesMonthlyStatsFees,
  type SalesMonthlyStatsFee,
  type SalesMonthlyStatsOverview,
  type SalesMonthlyStatsPerson
} from '../../api/services/salesMonthlyStats';
import { appNavCenters } from '../../app/routes';
import { usePermission } from '@lib/permission';
import { SalesMonthlyStatsSheetOrder } from './SalesMonthlyStatsSheets';
import './SalesMonthlyStatsPage.css';

function currentMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthFromLocation() {
  const month = new URLSearchParams(window.location.search).get('month');
  return month && /^\d{4}-\d{2}$/.test(month) ? month : currentMonth();
}

function navigateTo(href: string) {
  window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }));
}

type FeeDraft = { key: string; label: string; amount: string; direction: 'add' | 'subtract' };

function draftsFromFees(fees: SalesMonthlyStatsFee[]): FeeDraft[] {
  return fees.map((fee) => ({ key: fee.id, label: fee.label, amount: fee.amount, direction: fee.direction }));
}

function PersonCard({
  person,
  canManage,
  locked,
  expanded,
  onToggle,
  onSaved,
  onError
}: {
  person: SalesMonthlyStatsPerson;
  canManage: boolean;
  locked: boolean;
  expanded: boolean;
  onToggle: () => void;
  onSaved: (overview: SalesMonthlyStatsOverview) => void;
  onError: (message: string) => void;
}) {
  const [fees, setFees] = useState<FeeDraft[]>(() => draftsFromFees(person.fees));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setFees(draftsFromFees(person.fees));
  }, [person.fees]);

  async function saveFees() {
    setSaving(true);
    try {
      const result = await saveSalesMonthlyStatsFees(person.id, fees.map((fee) => ({
        label: fee.label,
        amount: fee.amount,
        direction: fee.direction
      })));
      onSaved(result.data);
    } catch (error) {
      onError(getApiErrorMessage(error, '保存费用失败。'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="sales-monthly-stats__person">
      <div className="sales-monthly-stats__person-head">
        <div>
          <h3>{person.salespersonName}</h3>
          <p>来源文件 {person.sourceFilename}</p>
          <div className="sales-monthly-stats__metrics">
            <span>总销售额 {person.grossAmount}</span>
            <span>费用净额 {person.feeNetAmount}</span>
            <span>计算提成 {person.commissionAmount}</span>
          </div>
        </div>
        <Button onClick={onToggle} variant="ghost">{expanded ? '收起明细' : '展开明细'}</Button>
      </div>
      {expanded ? (
        <>
          <SalesMonthlyStatsSheetOrder
            emptyDescription="确认导入后会显示各 Sheet 的 J 列末行合计。"
            grossAmount={person.grossAmount}
            preferenceKey={`sales-monthly-stats.sheets.${person.id}`}
            sheets={person.sheets}
          />
          <div className="sales-monthly-stats__fees">
            <SectionHeader description="有费用时，结算单才会显示费用行和“总共计算提成部分”。" headingLevel={3} title="加减费用" />
            {fees.map((fee) => (
              <div className="sales-monthly-stats__fee-row" key={fee.key}>
                <FormField label="费用名称"><Input disabled={!canManage || locked} onChange={(event) => setFees((current) => current.map((item) => item.key === fee.key ? { ...item, label: event.target.value } : item))} value={fee.label} /></FormField>
                <FormField label="金额"><Input disabled={!canManage || locked} inputMode="decimal" onChange={(event) => setFees((current) => current.map((item) => item.key === fee.key ? { ...item, amount: event.target.value } : item))} value={fee.amount} /></FormField>
                <FormField label="方向"><SegmentedControl ariaLabel={`${fee.label || '费用'}方向`} disabled={!canManage || locked} onValueChange={(value) => setFees((current) => current.map((item) => item.key === fee.key ? { ...item, direction: value as FeeDraft['direction'] } : item))} options={[{ value: 'subtract', label: '减' }, { value: 'add', label: '加' }]} value={fee.direction} /></FormField>
                <Button disabled={!canManage || locked} onClick={() => setFees((current) => current.filter((item) => item.key !== fee.key))} variant="ghost">删除</Button>
              </div>
            ))}
            <div className="sales-monthly-stats__actions">
              <Button disabled={!canManage || locked} onClick={() => setFees((current) => [...current, { key: `draft-${current.length + 1}`, label: '', amount: '', direction: 'subtract' }])}>添加费用</Button>
              <Button disabled={!canManage || locked} loading={saving} loadingLabel="正在保存" onClick={() => void saveFees()} variant="primary">保存费用</Button>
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
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    listSalesMonthlyStats(month)
      .then((response) => {
        if (!active) return;
        setData(response.data);
        setExpanded((current) => {
          const next = { ...current };
          for (const person of response.data.people) {
            if (next[person.id] === undefined) next[person.id] = true;
          }
          return next;
        });
        setMessage(null);
      })
      .catch((error) => active && setMessage(getApiErrorMessage(error, '销售月度统计加载失败。')))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [month, reload]);

  const people = data?.people ?? [];
  const kpis = useMemo(() => [
    { title: '总销售额', value: data?.summary.grossAmount ?? '—' },
    { title: '费用净额', value: data?.summary.feeNetAmount ?? '—' },
    { title: '计算提成部分', value: data?.summary.commissionAmount ?? '—' },
    { title: '人数', value: data ? String(data.summary.personCount) : '—' }
  ], [data]);

  async function copySettlement() {
    const text = data?.settlementCopy ?? '';
    if (!text) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(text);
      setMessage('结算单已复制。');
    } catch {
      setMessage('复制失败，请手动选择文案。');
    }
  }

  return (
    <AppShell activeCenter="sales" activePage="sales-monthly-stats" navModel={appNavCenters}>
      <div className="sales-monthly-stats">
        <PageHeader
          title="销售月度统计中心"
          description="按月汇总每位销售附件里各 Sheet 的 J 列末行金额，再加减费用后得到提成计算底数。这里不是销售数据看板或出库金额。"
          status={data?.locked ? '已锁账' : '可维护'}
          primaryAction={canManage ? { key: 'import', label: '导入销量附件', onClick: () => navigateTo(`/sales/monthly-stats/import?month=${month}`) } : undefined}
          secondaryActions={[{ key: 'refresh', label: '刷新', onClick: () => setReload((value) => value + 1) }]}
        />
        <section className="sales-monthly-stats__panel">
          <div className="sales-monthly-stats__toolbar">
            <FormField label="结算月份"><DatePicker ariaLabel="结算月份" mode="month" onValueChange={setMonth} value={month} /></FormField>
          </div>
          {data?.locked ? <FeedbackNotice tone="warning">{month} 已月结，本页只读。如需处理差异，请通过月结校正流程追加记录。</FeedbackNotice> : null}
          {!canManage ? <FeedbackNotice tone="info">当前账号可查看销售月度统计，但不能导入附件或改费用。</FeedbackNotice> : null}
          <div className="sales-monthly-stats__kpis">
            {kpis.map((item) => <KpiCard key={item.title} title={item.title} value={item.value} />)}
          </div>
        </section>
        <section className="sales-monthly-stats__panel">
          <SectionHeader description="每人卡片内可展开工作表合计，并维护投流费、补贴等加减项。" meta={month} title={`${month} 销售明细`} />
          {loading ? <LoadingState label="正在加载销售月度统计" skeleton={{ rows: 6, variant: 'table' }} /> : people.length ? (
            <div className="sales-monthly-stats__people">
              {people.map((person) => (
                <PersonCard
                  canManage={canManage}
                  expanded={expanded[person.id] !== false}
                  key={person.id}
                  locked={Boolean(data?.locked)}
                  onError={setMessage}
                  onSaved={(overview) => setData(overview)}
                  onToggle={() => setExpanded((current) => ({ ...current, [person.id]: current[person.id] === false }))}
                  person={person}
                />
              ))}
            </div>
          ) : <EmptyState title="本月还没有销售统计" description="导入销量附件后，会按人汇总各 Sheet 的 J 列末行金额。" />}
        </section>
        <section className="sales-monthly-stats__settlement">
          <SectionHeader
            action={<Button disabled={!data?.people.length} onClick={() => void copySettlement()} variant="primary">复制结算单</Button>}
            description="这是给聊天或结算说明用的可复制文案，不是本页核对主表。无费用的人只保留总销售额。"
            title="结算单文案"
          />
          <pre className="sales-monthly-stats__settlement-copy">{data?.settlementCopy || '选择月份后生成结算单。'}</pre>
        </section>
        <OperationNotification message={message} tone={message?.includes('失败') ? 'error' : 'success'} />
      </div>
    </AppShell>
  );
}
