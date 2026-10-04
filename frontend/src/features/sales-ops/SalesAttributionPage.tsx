import { useEffect, useMemo, useState } from 'react';
import { Input, Textarea, AppShell, Button, ConfirmDialog, DataTable, DatePicker, DetailDrawer, ErrorState, FeedbackNotice, FormField, LoadingState, MoneyText, OperationNotification, PageHeader, Select, StatusBadge, type Column } from '@ds';
import { appNavCenters } from '../../app/routes';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { assignSalesAttributions, listSalesAttributions, listSalesAttributionUsers, previewSalesAttributions, type SalesAttributionList, type SalesAttributionPreview, type SalesAttributionRow, type SalesAttributionUser } from '../../api/services/salesAttribution';
import { usePermission } from '@lib/permission';
import { getSalesDataWorkspaceAmounts, type SalesDataAmountRow } from '../../api/services/outbound';
import './SalesAttributionPage.css';

function currentMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

const previewStatus: Record<string, string> = {
  ready: '校验通过', reassign: '待复核', unchanged: '已生效', not_found: '数据冲突', ambiguous: '数据冲突'
};

type UserSummaryRow = Record<string, unknown> & { userId: string; userName: string; roleLabel: string; orderCount: number; quantity: number; salesAmountCents?: number };

export function SalesAttributionPage() {
  const canManage = usePermission('sales.attribution.manage');
  const canViewAmounts = usePermission('sales.view');
  const [month, setMonth] = useState(currentMonth);
  const [users, setUsers] = useState<SalesAttributionUser[]>([]);
  const [userId, setUserId] = useState('');
  const [orderText, setOrderText] = useState('');
  const [changeReason, setChangeReason] = useState('');
  const [data, setData] = useState<SalesAttributionList | null>(null);
  const [amounts, setAmounts] = useState<SalesDataAmountRow[]>([]);
  const [preview, setPreview] = useState<SalesAttributionPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    setPreview(null);
    const [year, monthNumber] = month.split('-').map(Number);
    const dateTo = `${month}-${String(new Date(year, monthNumber, 0).getDate()).padStart(2, '0')}`;
    Promise.all([listSalesAttributions(month), listSalesAttributionUsers(), canViewAmounts ? getSalesDataWorkspaceAmounts({ dateFrom: `${month}-01`, dateTo }) : Promise.resolve(null)])
      .then(([list, options, amountResponse]) => {
        if (!active) return;
        setData(list.data);
        setUsers(options.data);
        setAmounts(amountResponse?.data.dimensions.salesAttributions ?? []);
        setUserId((current) => current || options.data[0]?.id || '');
        setMessage(null);
      })
      .catch((error) => { if (active) { setData(null); setAmounts([]); setLoadError(getApiErrorMessage(error, '销售归属加载失败。')); } })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [canViewAmounts, month, reload]);

  const userOptions = useMemo(() => users.map((user) => ({ value: user.id, label: `${user.name} · ${user.roleLabel}` })), [users]);
  const userSummary = useMemo<UserSummaryRow[]>(() => {
    const amountByUser = new Map(amounts.map((row) => [row.id, row.salesAmountCents]));
    return (data?.userSummary ?? []).map((row) => ({ ...row, salesAmountCents: amountByUser.get(row.userId) }));
  }, [amounts, data?.userSummary]);
  const userSummaryColumns: Array<Column<UserSummaryRow>> = [
    { key: 'userName', title: '用户', minWidth: 150 },
    { key: 'roleLabel', title: '岗位', minWidth: 120 },
    { key: 'orderCount', title: '订单数', width: 100, align: 'right', sortable: true },
    { key: 'quantity', title: '出库量', width: 110, align: 'right', sortable: true },
    ...(canViewAmounts ? [{ key: 'salesAmountCents' as const, title: '销售金额', width: 140, align: 'right' as const, sensitive: true, render: (row: UserSummaryRow) => typeof row.salesAmountCents === 'number' ? <MoneyText value={row.salesAmountCents / 100} /> : '—' }] : [])
  ];
  const columns: Array<Column<SalesAttributionRow>> = [
    { key: 'orderNo', title: '订单号', width: 190, sortable: true },
    { key: 'shopName', title: '店铺', width: 150, sortable: true },
    { key: 'quantity', title: '出库量', width: 100, align: 'right', sortable: true },
    { key: 'lastDate', title: '最近出库日期', width: 130, sortable: true },
    { key: 'attributedUserName', title: '销售归属', width: 150, sortable: true, render: (row) => row.attributedUserName || '未分配' },
    { key: 'attributedUserRole', title: '用户岗位', width: 120, render: (row) => row.attributedUserRole || '—' }
  ];

  async function checkOrders() {
    setChecking(true);
    setMessage(null);
    try {
      const response = await previewSalesAttributions({ settlementMonth: month, userId, orderNumbers: orderText });
      setPreview(response.data);
    } catch (error) {
      setPreview(null);
      setMessage(getApiErrorMessage(error, '订单检查失败。'));
    } finally {
      setChecking(false);
    }
  }

  async function confirmAssignment() {
    setSaving(true);
    try {
      const response = await assignSalesAttributions({ settlementMonth: month, userId, orderNumbers: orderText, changeReason });
      setMessage(`销售归属已保存：变更 ${response.data.changed} 个订单，无需变更 ${response.data.unchanged} 个。`);
      setPreview(null);
      setOrderText('');
      setChangeReason('');
      setConfirmOpen(false);
      setAssignmentOpen(false);
      setReload((value) => value + 1);
    } catch (error) {
      setMessage(getApiErrorMessage(error, '销售归属保存失败。'));
      setConfirmOpen(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell activeCenter="sales" activePage="sales-attribution" navModel={appNavCenters}>
      <div className="sales-attribution">
        <PageHeader
          title="销售归属"
          description="按结算月份把一批订单归属到指定系统用户。销售归属用于销售统计以及后续利润、工资和提成计算。"
          locked={data?.locked}
          primaryAction={canManage ? { key: 'assign', label: '批量设置归属', disabled: loading || Boolean(data?.locked) || Boolean(loadError), onClick: () => setAssignmentOpen(true) } : undefined}
          secondaryActions={[{ key: 'refresh', label: '刷新', onClick: () => setReload((value) => value + 1) }]}
        />
        <div className="sales-attribution__scope">
          <FormField label="结算月份"><DatePicker ariaLabel="结算月份" mode="month" value={month} onValueChange={setMonth} /></FormField>
          {!loading && data ? <div className="sales-attribution__chips"><span className="ds-chip">订单 {data.summary.totalOrders}</span><span className="ds-chip">已分配 {data.summary.assignedOrders}</span><StatusBadge label={`未分配 ${data.summary.unassignedOrders}`} status={data.summary.unassignedOrders > 0 ? 'warning' : 'normal'} /></div> : null}
        </div>
        {data?.locked ? <FeedbackNotice tone="warning">{month} 已月结，本页只读。</FeedbackNotice> : null}
        {!canManage ? <FeedbackNotice tone="info">当前账号可查看销售归属，但没有批量设置权限。</FeedbackNotice> : null}
        <OperationNotification message={message} tone={message?.includes('失败') ? 'error' : 'success'} />
        <section className="sales-attribution__panel">
          <div className="sales-attribution__heading"><div><h2>{month} 订单归属</h2><p>数据来自当月已写入的有效出库明细，同一店铺的相同订单号合并显示。</p></div></div>
          {loadError ? <ErrorState title="销售归属暂不可用" description={loadError} onRetry={() => setReload((value) => value + 1)} /> : loading ? <LoadingState label="正在加载订单归属" skeleton={{ rows: 8, variant: 'table' }} /> : <DataTable columns={columns} density="compact" emptyState={{ title: '本月暂无订单', description: '确认销售数据导入后，订单会显示在这里。' }} preferenceKey="sales-attribution.orders" quickSearch rowKey="id" rows={[...(data?.rows ?? [])].sort((left, right) => Number(Boolean(left.attributedUserId)) - Number(Boolean(right.attributedUserId)))} toolbar={{ densityToggle: true, columnToggle: true }} />}
        </section>
        {!loading && !loadError && userSummary.length ? <section className="sales-attribution__panel"><div className="sales-attribution__heading"><div><h2>{month} 用户销售汇总</h2><p>按销售归属汇总当月订单数、出库量和权限范围内的销售金额。</p></div></div><DataTable columns={userSummaryColumns} density="compact" emptyState={{ title: '暂无汇总', description: '设置销售归属后显示。' }} preferenceKey="sales-attribution.users" rowKey="userId" rows={userSummary} /></section> : null}
        <DetailDrawer open={assignmentOpen} onClose={() => { if (!checking && !saving) setAssignmentOpen(false); }} title="批量设置订单归属" subtitle={`${month} · 改派已有归属必须填写原因`}>
          <FeedbackNotice tone="info">一个订单号在当月只匹配一个店铺时才能批量确认。</FeedbackNotice>
          <div className="sales-attribution__workflow">
            <div className="sales-attribution__form">
              <FormField label="归属用户"><Select ariaLabel="归属用户" options={userOptions} value={userId} onValueChange={setUserId} /></FormField>
              <FormField className="sales-attribution__orders" label="订单号"><Textarea aria-label="订单号" className="sales-attribution__textarea ds-scrollarea" placeholder={'每行输入一个订单号\n也支持使用逗号分隔'} rows={5} value={orderText} onChange={(event) => { setOrderText(event.target.value); setPreview(null); }} /></FormField>
              <FormField className="sales-attribution__reason" label="改派原因（仅改派时必填）"><Input value={changeReason} onChange={(event) => setChangeReason(event.target.value)} /></FormField>
            </div>
            <div className="sales-attribution__actions">
              <Button disabled={!canManage || Boolean(data?.locked) || !userId || !orderText.trim()} loading={checking} loadingLabel="正在检查" onClick={() => void checkOrders()}>检查订单</Button>
              <Button disabled={!preview || preview.summary.blocked > 0 || (preview.summary.reassign > 0 && !changeReason.trim()) || Boolean(data?.locked)} onClick={() => setConfirmOpen(true)} variant="primary">确认归属</Button>
            </div>
            {data?.locked ? <FeedbackNotice tone="warning">{month} 已月结，本页只读。如需处理差异，请通过月结校正流程追加记录。</FeedbackNotice> : null}
            {!canManage ? <FeedbackNotice tone="info">当前账号可查看销售归属，但没有批量设置权限。</FeedbackNotice> : null}
            {preview ? (
              <div className="sales-attribution__preview">
                <div className="sales-attribution__chips"><span className="ds-chip">输入 {preview.summary.total}</span><span className="ds-chip">可分配 {preview.summary.ready}</span><span className="ds-chip">将改派 {preview.summary.reassign}</span><span className="ds-chip">阻塞 {preview.summary.blocked}</span></div>
                {preview.rows.map((row) => <div className="sales-attribution__preview-row" key={`${row.orderNo}-${row.shopId ?? row.status}`}><span>{row.orderNo}</span><span>{row.shopName ?? '—'}</span><StatusBadge size="sm" status={previewStatus[row.status]} /></div>)}
              </div>
            ) : null}
          </div>
        </DetailDrawer>
      </div>
      <ConfirmDialog open={confirmOpen} title={`确认设置 ${preview?.summary.total ?? 0} 个订单的销售归属？`} description={`目标用户：${preview?.user.name ?? '—'}。此操作会影响销售统计和后续结算。`} confirmText="确认设置" loading={saving} onCancel={() => !saving && setConfirmOpen(false)} onConfirm={() => void confirmAssignment()} />
    </AppShell>
  );
}
