import { useState } from 'react';
import {
  AppShell,
  AuditLogTimeline,
  Button,
  ChangeDiffPanel,
  Combobox,
  ConfirmDialog,
  DataTable,
  DateText,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FilterBar,
  KpiCard,
  LoadingSkeleton,
  MoneyText,
  NoPermissionState,
  PageHeader,
  PercentText,
  QuantityText,
  SegmentedControl,
  Select,
  StatusBadge,
  Switch,
  Tabs,
  VersionTimeline
} from '@ds';
import { ProfitWaterfall } from '@bc';
import { zhCN } from '../../i18n/zhCN';
import { appNavCenters } from '../../app/routes';
import type { Column } from '../components/DataTable';

const tableRows = [
  { id: 'Q-2026-0481', channel: '抖音', amount: 69, margin: -12.7, status: '低于底价', date: '2026-05-20' },
  { id: 'Q-2026-0455', channel: '天猫', amount: 99, margin: 25.3, status: '已生效', date: '2026-04-01' }
];

const tableColumns: Column<(typeof tableRows)[number]>[] = [
  { key: 'id', title: '报价编号', type: 'text', sortable: true },
  { key: 'channel', title: '平台', type: 'text' },
  { key: 'amount', title: '报价金额', type: 'money' },
  { key: 'margin', title: '相对底价', type: 'percent' },
  { key: 'status', title: '状态', type: 'status' },
  { key: 'date', title: '生效时间', type: 'date' }
];

const versions = [
  { id: 'v3', versionNo: 'v3', status: '已生效', effectiveFrom: '2026-05-20', effectiveTo: null, changeReason: '618 达人专属价', createdBy: 'U-SA-01' },
  { id: 'v2', versionNo: 'v2', status: '已失效', effectiveFrom: '2026-03-01', effectiveTo: '2026-05-19', changeReason: '常规合作', createdBy: 'U-SA-01' }
];

const waterfall = [
  { key: 'gross_sales', label: '销售额', type: 'total' as const, value: 2480000 },
  { key: 'refunds', label: '退款', type: 'decrease' as const, value: -186000 },
  { key: 'net_sales', label: '净销售额', type: 'subtotal' as const, value: 2294000 },
  { key: 'bom_cost', label: 'BOM成本', type: 'decrease' as const, value: -1261700 },
  { key: 'gross_profit', label: '产品毛利', type: 'subtotal' as const, value: 1032300 },
  { key: 'express', label: '快递成本', type: 'decrease' as const, value: -94000 },
  { key: 'channel_profit', label: '店铺贡献利润', type: 'subtotal' as const, value: 612740 }
];

export function DesignSystemPreview() {
  const [modalOpen, setModalOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('overview');
  const [motionMode, setMotionMode] = useState('standard');
  const [motionEnabled, setMotionEnabled] = useState(true);
  const [motionOption, setMotionOption] = useState('上海仓');
  const [filters, setFilters] = useState<Record<string, unknown>>({ channel: 'douyin' });

  return (
    <AppShell activeCenter="system" activePage="design-system" navModel={appNavCenters}>
      <div className="ds-preview">
        <PageHeader
          breadcrumbs={[{ label: '开发预览' }]}
          title="设计系统预览"
          code="/design-system"
          status="已生效"
          description={`${zhCN.appName}的组件基础预览；这里是组件展示面，不是业务页面。`}
          primaryAction={{ key: 'modal', label: '打开弹窗', onClick: () => setModalOpen(true) }}
          secondaryActions={[{ key: 'dialog', label: '确认弹窗', onClick: () => setDialogOpen(true) }]}
          meta={<span className="ds-chip">店铺贡献利润为经营估算，≠ 财务净利润</span>}
        />

        <section className="ds-preview__section">
          <h2>关键指标卡片</h2>
          <div className="ds-preview__grid">
            <KpiCard title="店铺贡献利润" value={612740} format="money" trend={{ value: 3.2, direction: 'up', label: '较上月' }} />
            <KpiCard title="库存预警数" value={12} format="quantity" unit="项" status="warning" />
            <KpiCard title="低于底价报价" value={3} format="number" status="danger" />
            <KpiCard title="加载中" value={null} loading />
            <KpiCard title="敏感金额" value={100000} format="money" sensitive />
          </div>
        </section>

        <section className="ds-preview__section">
          <h2>数值基础组件</h2>
          <div className="ds-preview__surface">
            <div className="ds-field">
              <MoneyText value={-1280.5} colored />
              <MoneyText value={1000} sensitive />
              <MoneyText abbreviate value={123456789} />
              <PercentText value={12.4} kind="trend" />
              <PercentText value={-8.6} kind="trend" />
              <DateText value="2026-05-20T10:12:00+08:00" format="datetime" />
              <DateText range={['2026-01-01', null]} />
              <QuantityText value={4820} unit="件" warn />
            </div>
          </div>
        </section>

        <section className="ds-preview__section">
          <h2>状态标签</h2>
          <div className="ds-preview__surface">
            <div className="ds-field">
              {['active', 'success', 'pending', 'warning', 'danger', 'locked', 'disabled', 'archived'].map((status) => (
                <StatusBadge key={status} status={status} />
              ))}
            </div>
          </div>
        </section>

        <section className="ds-preview__section">
          <h2>数据表状态</h2>
          <FilterBar
            filters={[{ key: 'channel', label: '平台', type: 'select', options: [{ label: '抖音', value: 'douyin' }, { label: '天猫', value: 'tmall' }] }]}
            value={filters}
            onChange={setFilters}
            quickSearch
          />
          <DataTable
            columns={tableColumns}
            filters={[
              { key: 'channel', label: '平台', type: 'select', options: [{ label: '抖音', value: '抖音' }, { label: '天猫', value: '天猫' }] },
              { key: 'status', label: '状态', type: 'select', options: [{ label: '低于底价', value: '低于底价' }, { label: '已生效', value: '已生效' }] }
            ]}
            quickSearch
            rows={tableRows}
            rowKey="id"
            rowStatus={(row) => (row.status === '低于底价' ? 'danger' : 'active')}
            toolbar={{ export: { scope: 'quotes' } }}
          />
          <div className="ds-preview__grid">
            <DataTable columns={tableColumns} rows={[]} rowKey="id" />
            <DataTable columns={tableColumns} rows={[]} rowKey="id" loading />
            <DataTable columns={tableColumns} rows={[]} rowKey="id" error={{ message: '报价加载失败', code: 'QUOTE_500' }} />
            <DataTable columns={tableColumns} rows={[]} rowKey="id" noPermission requiredPermission="quote.view" />
          </div>
        </section>

        <section className="ds-preview__section">
          <h2>导航与历史</h2>
          <div className="ds-preview__surface">
            <Tabs items={[{ key: 'overview', label: '概览' }, { key: 'history', label: '版本', count: 2 }]} active={activeTab} onChange={setActiveTab} />
            <VersionTimeline versions={versions} currentId="v3" comparable />
            <ChangeDiffPanel rows={[{ field: '报价金额', before: 89, after: 69, reason: '618 达人专属价' }]} valueType="money" />
            <AuditLogTimeline entries={[{ id: '1', at: '2026-05-20T10:12:00+08:00', operator: 'U-SA-01', action: '新增报价版本', target: 'Q-2026-0481', source: 'page' }]} />
          </div>
        </section>

        <section className="ds-preview__section">
          <h2>动作与切换</h2>
          <div className="ds-preview__surface">
            <div className="ds-field">
              <SegmentedControl
                ariaLabel="动效密度"
                onValueChange={setMotionMode}
                options={[
                  { label: '紧凑', value: 'compact' },
                  { label: '标准', value: 'standard' }
                ]}
                value={motionMode}
              />
              <Switch checked={motionEnabled} label="启用即时反馈" onCheckedChange={setMotionEnabled} />
              <Select
                ariaLabel="选择仓库"
                onValueChange={setMotionOption}
                options={[
                  { label: '上海仓', value: '上海仓' },
                  { label: '广州仓', value: '广州仓' }
                ]}
                value={motionOption}
              />
              <Combobox
                ariaLabel="查找仓库"
                onChange={setMotionOption}
                options={[
                  { label: '上海仓', value: '上海仓' },
                  { label: '广州仓', value: '广州仓' }
                ]}
                value={motionOption}
              />
              <Button onClick={() => setDialogOpen(true)}>查看确认动效</Button>
            </div>
          </div>
        </section>

        <section className="ds-preview__section">
          <h2>状态组件</h2>
          <div className="ds-preview__grid">
            <EmptyState title="暂无数据" />
            <ErrorState description="利润数据加载失败" errorCode="PROFIT_500" />
            <NoPermissionState requiredPermission="profit.field.view" />
            <LoadingSkeleton rows={2} variant="kpi" />
          </div>
        </section>

        <section className="ds-preview__section">
          <h2>利润拆解组件</h2>
          <ProfitWaterfall steps={waterfall} />
        </section>

        <DetailDrawer
          footerActions={[{ key: 'void', label: '作废', variant: 'danger', onClick: () => setModalOpen(false) }]}
          onClose={() => setModalOpen(false)}
          open={modalOpen}
          status="已生效"
          subtitle="抖音店铺 · 馥植广荟食品专卖店"
          title="报价 Q-2026-0481"
          width="lg"
        >
          <VersionTimeline versions={versions} currentId="v3" />
        </DetailDrawer>
        <ConfirmDialog
          description="锁账后该月数据不可直接修改，仅可反结账或调整记录。"
          onCancel={() => setDialogOpen(false)}
          onConfirm={() => setDialogOpen(false)}
          open={dialogOpen}
          requireTyping="锁定"
          risk="danger"
          title="锁定 2026-05 月结"
        />
      </div>
    </AppShell>
  );
}
