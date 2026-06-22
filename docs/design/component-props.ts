/**
 * Component Props Spec — Retail Business OS Design System
 * version: 1.0
 *
 * 本文件是 03-component-spec.md 的 TypeScript Props 规范化产物。
 * 约定：
 *  - 注释中 `@default` 表示建议默认值；无则为必填或无默认。
 *  - 颜色/尺寸不以裸值传入，只接受语义 token 引用或语义枚举（见 02-design-tokens.md / tokens.json）。
 *  - 所有数据型组件必须实现 loading / empty / error / no-permission 四态。
 *  - 支持页面：Product 详情 / Sales Unit / 渠道报价 / 利润看板 / 月结校正 / 业绩提成。
 */

/* =====================================================================
 * 0. 共享基础类型（Shared / Domain Types）
 * ===================================================================== */

/** 8 个全局状态语义；颜色由 tokens.color.status.* 决定 */
export type StatusSemantic =
  | 'active'    // 已生效 / 已上市 / 已上架 / 启用
  | 'success'   // 校验通过 / 导入成功 / 入账成功
  | 'pending'   // 待确认 / 审核中 / 校正中 / 草稿
  | 'warning'   // 库存预警 / 成本缺失 / 接近底价
  | 'danger'    // 低于底价 / 金额异常 / 导入失败 / 数据冲突
  | 'locked'    // 已锁账 / 月结锁定
  | 'disabled'  // 停用
  | 'archived'; // 归档 / 已失效 / 已作废 / 已下架

/** 中文业务状态原文；经 resolveStatus() 映射到 StatusSemantic */
export type BusinessStatus = string;

/** 权限码，例如 'product.edit' | 'profit.field.view' | 'export.excel' | 'quote.create' */
export type PermissionKey = string;

/** 表格密度档位 */
export type TableDensity = 'comfortable' | 'standard' | 'compact';

/** 通用操作按钮定义 */
export interface ActionItem {
  /** 唯一 key */ key: string;
  /** 按钮文案（必填，破坏性操作禁用纯图标） */ label: string;
  /** 点击回调 */ onClick: () => void;
  /** 图标名（来自统一图标集） @default undefined */ icon?: string;
  /** 视觉强调：主按钮/次按钮/危险；行操作按钮不得用 ghost @default 'secondary' */ variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  /** 所需权限码；无权限按钮隐藏或禁用 @default undefined */ permission?: PermissionKey;
  /** 是否禁用 @default false */ disabled?: boolean;
  /** 是否处理中 @default false */ loading?: boolean;
}

/** 面包屑节点 */
export interface Crumb {
  label: string;
  /** 路由 href，最后一节可省 @default undefined */ href?: string;
}

/** 错误信息 */
export interface ErrorInfo {
  message: string;
  /** 业务/HTTP 错误码 @default undefined */ code?: string;
}

/** 加载/空/错误/无权限四态（数据组件统一接收） */
export interface AsyncStateProps {
  /** 是否加载中 @default false */ loading?: boolean;
  /** 错误态；非空即渲染 ErrorState @default undefined */ error?: ErrorInfo | null;
  /** 无权限态；true 渲染 NoPermissionState @default false */ noPermission?: boolean;
  /** 所需权限码（配合 noPermission 文案） @default undefined */ requiredPermission?: PermissionKey;
}

/** 月结锁定上下文（凡涉及金额/快照的组件接收） */
export interface MonthCloseLock {
  /** 是否已锁账 @default false */ locked?: boolean;
  /** 锁定月份 'YYYY-MM' @default undefined */ lockedMonth?: string;
  /** 锁定原因提示 @default '该月已锁账，请通过反结账/调整记录处理' */ lockReason?: string;
}

/** 分页状态 */
export interface PaginationState {
  page: number;
  pageSize: number;
  total: number;
  /** 'paged' 普通分页 | 'virtual' 虚拟滚动（≥1000 行必用） @default 'paged' */
  mode?: 'paged' | 'virtual';
}

/** 排序状态 */
export interface SortState {
  field: string;
  direction: 'asc' | 'desc';
}

/* =====================================================================
 * 1. PageHeader
 * 用途：页面标题区——面包屑/标题/对象状态/主操作/Tabs/口径标签
 * 页面：所有页面顶部第一块
 * ===================================================================== */
export interface PageHeaderProps {
  /** 面包屑（必填，至少 1 节） */
  breadcrumbs: Crumb[];
  /** 页面/对象标题（必填）。例：'无线充电器 Pro' */
  title: string;
  /** 标题副文本（如 product_code）。@default undefined */
  subtitle?: string;
  /** 对象状态徽标（业务状态或语义）。@default undefined。例：'已上市' */
  status?: BusinessStatus | StatusSemantic;
  /** 月结锁定标记，显示锁图标。@default false */
  locked?: boolean;
  /** 主操作（最多 1 个）。@default undefined */
  primaryAction?: ActionItem;
  /** 次操作（建议 ≤2，其余进更多菜单）。@default [] */
  secondaryActions?: ActionItem[];
  /** Tab 模型；传入则渲染 Tabs 条。@default undefined */
  tabs?: TabsProps;
  /** 标题下方挂载区（口径标签等，如利润看板"≠ 财务净利润"）。@default undefined */
  meta?: React.ReactNode;
  /**
   * @example
   * <PageHeader
   *   breadcrumbs={[{label:'产品中心',href:'/product'},{label:'无线充电器 Pro'}]}
   *   title="无线充电器 Pro" subtitle="WCG-PRO-01" status="已上市"
   *   primaryAction={{key:'edit',label:'编辑',onClick:onEdit,variant:'primary',permission:'product.edit'}}
   *   tabs={tabs} />
   */
}

/* =====================================================================
 * 2. KpiCard
 * 用途：关键指标（销售额/毛利/库存预警/提成）
 * 页面：工作台 / 利润看板 / 业绩看板 / 对象详情 KPI 区
 * ===================================================================== */
export interface KpiCardProps extends AsyncStateProps {
  /** 指标标题（必填）。例：'渠道贡献利润' */
  title: string;
  /** 指标值（必填）。number 经 format 格式化；string 直显 */
  value: number | string | null;
  /** 单位（quantity 场景）。@default undefined。例：'件' */
  unit?: string;
  /** 值格式化方式。@default 'number' */
  format?: 'money' | 'percent' | 'quantity' | 'number';
  /** 趋势/同环比。@default undefined */
  trend?: {
    value: number;
    direction: 'up' | 'down' | 'flat';
    /** 趋势说明，如 '较上月'。@default undefined */ label?: string;
  };
  /** 卡片状态色调。@default 'normal' */
  status?: 'normal' | 'warning' | 'danger';
  /** 是否敏感字段（无字段权限脱敏为 ¥••••）。@default false */
  sensitive?: boolean;
  /** 点击钻取。@default undefined */
  onClick?: () => void;
  /** 口径 tooltip。@default undefined */
  caliperHint?: string;
  /**
   * @example
   * <KpiCard title="渠道贡献利润" value={612740} format="money"
   *   trend={{value:3.2,direction:'up',label:'较上月'}} sensitive onClick={drill} />
   */
}

/* =====================================================================
 * 3. DataTable（系统唯一数据表）
 * 页面：Product/SU/报价/销售明细/库存/月结校正/利润明细 等所有列表
 * ===================================================================== */
export interface Column<T = any> {
  /** 数据键（必填） */ key: keyof T & string;
  /** 列标题（必填） */ title: string;
  /** 列宽 px 或 'auto'。@default 'auto' */ width?: number | 'auto';
  /** 对齐逃生口；默认由 DataTable 自动判断：非数字居中，money/percent/quantity 或实际 number 右对齐。页面通常不配置。 */ align?: 'left' | 'right' | 'center';
  /** 冻结。@default undefined */ frozen?: 'left' | 'right';
  /** 可排序。@default false */ sortable?: boolean;
  /** 单元类型；驱动值原子渲染。@default 'text' */
  type?: 'text' | 'money' | 'percent' | 'date' | 'quantity' | 'status';
  /** 敏感列（无字段权限脱敏）。@default false */ sensitive?: boolean;
  /** 自定义渲染（优先于 type）。@default undefined */ render?: (row: T) => React.ReactNode;
}

export interface SelectionState<T = any> {
  selectedKeys: Array<string | number>;
  onChange: (keys: Array<string | number>, rows: T[]) => void;
}

export interface DataTableProps<T = any> extends AsyncStateProps {
  /** 列定义（必填） */
  columns: Column<T>[];
  /** 行数据（必填） */
  rows: T[];
  /** 行唯一键字段（必填） */
  rowKey: keyof T & string;
  /** 密度。@default 'standard'（超宽长表用 'compact'） */
  density?: TableDensity;
  /** 排序状态（受控）。@default undefined */
  sort?: SortState;
  /** 排序变更。@default undefined */
  onSortChange?: (s: SortState) => void;
  /** 行选择（批量操作）。@default undefined */
  selection?: SelectionState<T>;
  /** 批量操作条按钮。@default [] */
  batchActions?: ActionItem[];
  /** 分页/虚拟滚动。@default { mode:'paged', pageSize:20 } */
  pagination?: PaginationState;
  /** 行级状态 → 左侧 3px 状态条。@default undefined */
  rowStatus?: (row: T) => StatusSemantic | undefined;
  /** 行点击（开抽屉/详情）。@default undefined */
  onRowClick?: (row: T) => void;
  /** 工具条能力。@default 全开 */
  toolbar?: {
    densityToggle?: boolean;
    columnToggle?: boolean;
    /** 导出配置（受 export 权限）。@default undefined */
    export?: { scope: string; permission?: PermissionKey };
  };
  /** 空态自定义。@default 通用 EmptyState */
  emptyState?: EmptyStateProps;
  /** 列配置持久化键（按用户+页面记忆）。@default undefined */
  persistKey?: string;
  /**
   * @example
   * <DataTable<Quote> columns={cols} rows={quotes} rowKey="id" density="standard"
   *   rowStatus={r => r.below_floor ? 'danger' : 'active'}
   *   onRowClick={openDrawer}
   *   toolbar={{densityToggle:true,columnToggle:true,export:{scope:'channel_quotes',permission:'export.excel'}}} />
   */
}

/* =====================================================================
 * 4. FilterBar
 * 页面：报价 / 销售明细 / 利润看板 / 月结校正 等带筛选列表
 * ===================================================================== */
export interface FilterDef {
  /** 筛选键（必填） */ key: string;
  /** 标签（必填） */ label: string;
  /** 控件类型（必填） */ type: 'select' | 'multiSelect' | 'dateRange' | 'boolean' | 'search' | 'numberRange';
  /** 选项（select/multiSelect） @default undefined */ options?: Array<{ label: string; value: string | number }>;
  /** 占位 @default undefined */ placeholder?: string;
}

export interface SavedView {
  id: string;
  name: string;
  value: Record<string, unknown>;
}

export interface FilterBarProps {
  /** 筛选定义（必填） */
  filters: FilterDef[];
  /** 当前值（受控，必填） */
  value: Record<string, unknown>;
  /** 值变更（必填） */
  onChange: (value: Record<string, unknown>) => void;
  /** 即时筛选 or 点"应用"。@default 'instant' */
  mode?: 'instant' | 'apply';
  /** 全局快搜框。@default false */
  quickSearch?: boolean;
  /** 已保存视图。@default [] */
  savedViews?: SavedView[];
  /** 保存当前为视图。@default undefined */
  onSaveView?: (name: string, value: Record<string, unknown>) => void;
  /**
   * @example
   * <FilterBar
   *   filters={[{key:'channel',label:'渠道',type:'select',options:channelOpts},
   *             {key:'below_floor',label:'低于底价',type:'boolean'},
   *             {key:'effective',label:'生效时间',type:'dateRange'}]}
   *   value={f} onChange={setF} mode="apply" quickSearch />
   */
}

/* =====================================================================
 * 5. StatusBadge
 * ===================================================================== */
export interface StatusBadgeProps {
  /** 业务状态原文或语义（必填）。例：'已锁账' | 'danger' */
  status: BusinessStatus | StatusSemantic;
  /** 覆盖显示文案。@default 取 status 原文 */
  label?: string;
  /** 尺寸。@default 'md' */
  size?: 'sm' | 'md';
  /** 关键状态（locked/danger/warning）附图标。@default true */
  withIcon?: boolean;
  /** tooltip 说明。@default undefined */
  hint?: string;
  /** 点击（用于筛选，可选）。@default undefined */
  onClick?: () => void;
  /**
   * @example <StatusBadge status="已锁账" withIcon />  // → locked 语义 + 锁图标
   */
}

/* =====================================================================
 * 6. MoneyText
 * ===================================================================== */
export interface MoneyTextProps {
  /** 金额；null 显示 '—'（必填） */
  value: number | null;
  /** 货币。@default 'CNY' */
  currency?: 'CNY' | 'USD';
  /** 小数位。@default 2（KPI 汇总可 0） */
  precision?: 0 | 2;
  /** 是否按正负上色（仅盈亏/趋势场景）。@default false */
  colored?: boolean;
  /** 敏感（无字段权限 → ¥••••）。@default false */
  sensitive?: boolean;
  /** 大数缩写（仅 KPI，明细禁用）。@default false */
  abbreviate?: boolean;
  /**
   * @example <MoneyText value={-186000} colored />  // -¥186,000.00（红）
   */
}

/* =====================================================================
 * 7. PercentText
 * ===================================================================== */
export interface PercentTextProps {
  /** 百分比数值（已是百分数，如 12.4 表示 12.4%）；null→'—'（必填） */
  value: number | null;
  /** 小数位。@default 1 */
  precision?: number;
  /** 'ratio' 占比(中性) | 'trend' 增长率(带方向色与箭头)。@default 'ratio' */
  kind?: 'ratio' | 'trend';
  /** 敏感脱敏。@default false */
  sensitive?: boolean;
  /**
   * @example <PercentText value={12.4} kind="trend" />  // ↑12.4%（绿）
   */
}

/* =====================================================================
 * 8. DateText
 * ===================================================================== */
export interface DateTextProps {
  /** ISO 日期/时间字符串；null→'—'（range 模式可省） */
  value?: string | null;
  /** 显示格式。@default 'date' */
  format?: 'date' | 'datetime' | 'relative';
  /** 生效区间 [from, to]；to=null 显示"至今"。@default undefined */
  range?: [string, string | null];
  /**
   * @example <DateText range={['2026-05-01', null]} />  // 2026-05-01 ~ 至今
   */
}

/* =====================================================================
 * 9. DetailDrawer
 * 页面：报价详情 / SU 速览 / 版本详情 / 异常行详情
 * ===================================================================== */
export interface DetailDrawerProps extends AsyncStateProps {
  /** 是否打开（必填，受控） */
  open: boolean;
  /** 标题（必填） */
  title: string;
  /** 副标题/编号。@default undefined */
  subtitle?: string;
  /** 头部状态徽标。@default undefined */
  status?: BusinessStatus | StatusSemantic;
  /** 宽度。@default 'md' */
  width?: 'md' | 'lg';
  /** 堆叠层级（≤2）。@default 1 */
  level?: 1 | 2;
  /** 内部分段 Tab。@default undefined */
  tabs?: TabsProps;
  /** 底部操作（受权限/锁定）。@default [] */
  footerActions?: ActionItem[];
  /** 月结锁定上下文。@default undefined */
  lock?: MonthCloseLock;
  /** Esc/遮罩关闭（必填） */
  onClose: () => void;
  /** 内容（必填） */
  children: React.ReactNode;
  /**
   * @example
   * <DetailDrawer open={open} title="报价 Q-2026-0481" status="已生效" width="lg"
   *   footerActions={[{key:'void',label:'作废',variant:'danger',permission:'quote.void',onClick:onVoid}]}
   *   onClose={close}><QuoteDetail/></DetailDrawer>
   */
}

/* =====================================================================
 * 10. Tabs（被 PageHeader / DetailDrawer 复用）
 * ===================================================================== */
export interface TabItem {
  key: string;
  label: string;
  /** 计数 badge。@default undefined */ count?: number;
  /** 禁用。@default false */ disabled?: boolean;
  /** 禁用 tooltip。@default undefined */ disabledHint?: string;
}
export interface TabsProps {
  /** Tab 项（必填） */ items: TabItem[];
  /** 当前激活 key（必填，受控） */ active: string;
  /** 切换（必填） */ onChange: (key: string) => void;
  /** 与 URL query 同步。@default false */ syncUrl?: boolean;
}

/* =====================================================================
 * 11. VersionTimeline
 * 页面：BOM 成本史 / 价格体系 / 报价版本 / SU 组件版本 / 提成规则
 * ===================================================================== */
export interface VersionNode {
  /** 版本唯一 id（必填） */ id: string;
  /** 版本号（必填）。例：'v6' */ versionNo: string;
  /** 状态（必填） */ status: BusinessStatus | StatusSemantic;
  /** 生效起（必填，ISO） */ effectiveFrom: string;
  /** 生效止；null=至今 */ effectiveTo: string | null;
  /** 变更原因。@default undefined */ changeReason?: string;
  /** 创建人。@default undefined */ createdBy?: string;
  /** 确认人。@default undefined */ approvedBy?: string;
  /** 创建时间 ISO。@default undefined */ createdAt?: string;
  /** 快照字段（抽屉展开用，任意键值）。@default undefined */ snapshot?: Record<string, unknown>;
}
export interface VersionTimelineProps extends AsyncStateProps {
  /** 版本列表（必填，组件内倒序展示） */
  versions: VersionNode[];
  /** 当前生效版本 id（高亮置顶，必填） */
  currentId: string;
  /** 节点点击（开详情抽屉）。@default undefined */
  onSelect?: (node: VersionNode) => void;
  /** 是否可选两版本对比。@default false */
  comparable?: boolean;
  /** 对比回调（触发 ChangeDiffPanel）。@default undefined */
  onCompare?: (a: VersionNode, b: VersionNode) => void;
  /**
   * @example
   * <VersionTimeline versions={costVersions} currentId="CV-12" comparable onCompare={openDiff} onSelect={openDrawer}/>
   */
}

/* =====================================================================
 * 12. ChangeDiffPanel
 * 页面：月结差异报告 / 版本对比 / 调整记录
 * ===================================================================== */
export interface DiffRow {
  /** 字段标签（必填） */ field: string;
  /** 原始值（必填） */ before: number | string | null;
  /** 校正/新值（必填） */ after: number | string | null;
  /** 变更原因。@default undefined */ reason?: string;
  /** 操作人。@default undefined */ operator?: string;
}
export interface ChangeDiffPanelProps extends AsyncStateProps {
  /** 差异行（必填） */
  rows: DiffRow[];
  /** 值类型（驱动值原子 + 差异计算）。@default 'text' */
  valueType?: 'money' | 'quantity' | 'percent' | 'text';
  /** 仅显示有差异行。@default false */
  onlyChanged?: boolean;
  /**
   * @example
   * <ChangeDiffPanel rows={diffRows} valueType="money" onlyChanged />
   */
}

/* =====================================================================
 * 13. ProfitWaterfall
 * 页面：利润与费用看板 / 达人利润看板 / 渠道贡献利润报表
 * ===================================================================== */
export interface WaterfallStep {
  /** 段 key（必填）。例：'refunds' */ key: string;
  /** 段标签（必填）。例：'退款' */ label: string;
  /** 段类型（必填）：起止/扣减/小计 */ type: 'total' | 'decrease' | 'increase' | 'subtotal';
  /** 段值（必填，扣减为负） */ value: number;
}
export interface ProfitWaterfallProps extends AsyncStateProps {
  /** 瀑布段（必填，按链路顺序） */
  steps: WaterfallStep[];
  /** 百分比基准。@default 'revenue'（销售额） */
  baseForPercent?: 'revenue';
  /** 展示模式。@default 'amount' */
  mode?: 'amount' | 'percent';
  /** 口径标签（必显）。@default '渠道贡献利润为经营估算，≠ 财务净利润' */
  caliperNote?: string;
  /** 段点击下钻。@default undefined */
  onStepClick?: (step: WaterfallStep) => void;
  /** 敏感脱敏。@default false */
  sensitive?: boolean;
  /** 月结锁定（读快照）。@default undefined */
  lock?: MonthCloseLock;
  /**
   * @example
   * <ProfitWaterfall steps={waterfall} mode="amount" onStepClick={drill}
   *   caliperNote="渠道贡献利润为经营估算，≠ 财务净利润" />
   */
}

/* =====================================================================
 * 14. ImportWizard
 * 页面：销售数据导入 / 快递账单导入 / 提成数据准备
 * ===================================================================== */
export interface ImportTemplate { id: string; name: string; platform: string; }
export interface FieldMapItem {
  /** 目标系统字段（必填） */ targetField: string;
  /** 是否必填映射 @default false */ required?: boolean;
  /** 候选源列。@default undefined */ sourceCandidates?: string[];
}
export interface ImportAnomaly {
  rowIndex: number;
  type: 'unmatched_code' | 'duplicate_order' | 'amount_invalid' | 'quantity_invalid';
  rawValue: unknown;
  suggestion?: string;
}
export interface ImportWizardProps {
  /** 可选导入模板（必填，可空数组） */
  templates: ImportTemplate[];
  /** 字段映射 schema（必填） */
  mappingSchema: FieldMapItem[];
  /** 文件上传回调（必填） */
  onUpload: (file: File, templateId?: string) => Promise<void>;
  /** 校验/匹配触发。@default undefined（内部默认走 api-client） */
  onValidate?: () => Promise<{ matched: number; unmatched: number; duplicate: number; abnormal: number }>;
  /** 异常处理回调（进异常池/挂起）。@default undefined */
  onResolveAnomaly?: (anomaly: ImportAnomaly, action: 'park' | 'skip' | 'fix') => void;
  /** 确认入账（必填，写批次+日志） */
  onConfirm: () => Promise<void>;
  /** 当前批次元信息。@default undefined */
  batchMeta?: { batchNo: string; fileName: string; total: number };
  /** 步骤变化回调。@default undefined */
  onStepChange?: (step: 'upload' | 'mapping' | 'validate' | 'anomaly' | 'confirm') => void;
  /**
   * @example
   * <ImportWizard templates={tpls} mappingSchema={schema}
   *   onUpload={upload} onConfirm={commitBatch} />
   */
}

/* =====================================================================
 * 15. AttributionEditor（业绩归属）
 * 页面：业绩归属管理 / 销售明细归属 / 月结业绩校正
 * ===================================================================== */
export interface AttributionRow {
  /** 归属人 id（必填） */ userId: string;
  /** 显示名（必填） */ userName: string;
  /** 角色（必填）。例：'销售' | '电商经理' | '市场经理' */ role: string;
  /** 归属比例 %（必填，合计须=requireSumTo） */ ratio: number;
  /** 归属金额（可由 totalAmount×ratio 自动算）。@default 自动计算 */ amount?: number;
}
export interface AttributionEditorProps extends AsyncStateProps {
  /** 被分配总额（必填） */
  totalAmount: number;
  /** 归属明细（必填，受控） */
  attributions: AttributionRow[];
  /** 可选归属人池（必填） */
  eligibleUsers: Array<{ id: string; name: string; role: string }>;
  /** 比例合计目标。@default 100 */
  requireSumTo?: number;
  /** 月结锁定 → 只读，改动走调整记录。@default false */
  locked?: boolean;
  /** 变更（必填） */
  onChange: (rows: AttributionRow[]) => void;
  /**
   * @example
   * <AttributionEditor totalAmount={50000} attributions={attrs}
   *   eligibleUsers={salesPeople} locked={isClosed} onChange={setAttrs} />
   */
}

/* =====================================================================
 * 16. CommissionRuleEditor（提成/达人佣金规则，版本化）
 * 页面：提成规则管理 / 达人佣金规则
 * ===================================================================== */
export type CommissionBase = 'net_sales' | 'gross_profit' | 'channel_profit';
export type CommissionModel = 'cps' | 'fixed_fee' | 'fixed_plus_cps' | 'tiered' | 'platform_managed' | 'sample_barter';
export interface CommissionTier {
  /** 区间下界（含） */ from: number;
  /** 区间上界（不含）；null=无上限 */ to: number | null;
  /** 该区间费率 %（tiered/cps） */ rate?: number;
}
export interface CommissionRule {
  id?: string;
  versionNo?: string;
  /** 计算基数（必填） */ base: CommissionBase;
  /** 计算模式（必填） */ model: CommissionModel;
  /** 固定费用（fixed_fee / fixed_plus_cps）。@default undefined */ fixedFee?: number;
  /** 比例 %（cps / fixed_plus_cps）。@default undefined */ rate?: number;
  /** 阶梯（tiered）。@default undefined */ tiers?: CommissionTier[];
  /** 生效起（必填，ISO） */ effectiveFrom: string;
  /** 适用对象（角色/人员/达人 id）。@default undefined */ appliesTo?: string[];
  status?: BusinessStatus | StatusSemantic;
}
export interface CommissionRuleEditorProps extends AsyncStateProps {
  /** 规则（必填，create 时为草稿） */
  rule: CommissionRule;
  /** 模式（必填）：新建/新版本/查看 */
  mode: 'create' | 'newVersion' | 'view';
  /** 可选基数。@default ['net_sales','gross_profit','channel_profit'] */
  bases?: CommissionBase[];
  /** 可选模式。@default 全部 */
  models?: CommissionModel[];
  /** 保存为新版本（必填，view 模式可省） */
  onSaveVersion?: (rule: CommissionRule) => Promise<void>;
  /**
   * @example
   * <CommissionRuleEditor rule={draft} mode="newVersion"
   *   bases={['net_sales','gross_profit','channel_profit']} onSaveVersion={save} />
   */
}

/* =====================================================================
 * 17. AuditLogTimeline
 * 页面：对象操作日志 / 系统操作日志 / API 调用日志 / 导出记录
 * ===================================================================== */
export interface AuditEntry {
  id: string;
  /** 时间 ISO（必填） */ at: string;
  /** 操作人（必填） */ operator: string;
  /** 操作人角色。@default undefined */ role?: string;
  /** 动作（必填）。例：'确认成本版本' */ action: string;
  /** 目标对象描述。@default undefined */ target?: string;
  /** 前后值摘要。@default undefined */ change?: { before?: unknown; after?: unknown };
  /** 来源。@default undefined */ source?: 'page' | 'api' | 'import';
}
export interface AuditLogTimelineProps extends AsyncStateProps {
  /** 日志条目（必填，不可编辑/删除） */
  entries: AuditEntry[];
  /** 加载更多。@default undefined */
  onLoadMore?: () => void;
  /** 是否还有更多。@default false */
  hasMore?: boolean;
  /**
   * @example <AuditLogTimeline entries={logs} hasMore onLoadMore={next} />
   */
}

/* =====================================================================
 * 18. EmptyState
 * ===================================================================== */
export interface EmptyStateProps {
  /** 变体。@default 'noData' */
  variant?: 'noData' | 'noResult';
  /** 图标名（线性图标，禁插画/emoji）。@default 按 variant */
  icon?: string;
  /** 主文案（必填） */
  title: string;
  /** 辅助说明。@default undefined */
  description?: string;
  /** 主操作（如"新增"/"清除筛选"）。@default undefined */
  action?: ActionItem;
  /**
   * @example <EmptyState variant="noResult" title="无匹配报价" action={{key:'clear',label:'清除筛选',onClick:clear}} />
   */
}

/* =====================================================================
 * 19. LoadingSkeleton
 * ===================================================================== */
export interface LoadingSkeletonProps {
  /** 骨架形态（必填，与目标同形保持布局稳定） */
  variant: 'table' | 'kpi' | 'chart' | 'detail';
  /** 行数（table/detail）。@default 6 */
  rows?: number;
  /**
   * @example <LoadingSkeleton variant="table" rows={8} />
   */
}

/* =====================================================================
 * 20. ErrorState
 * ===================================================================== */
export interface ErrorStateProps {
  /** 标题。@default '加载失败' */
  title?: string;
  /** 失败原因说明。@default undefined */
  description?: string;
  /** 错误码（可复制）。@default undefined */
  errorCode?: string;
  /** 重试回调。@default undefined */
  onRetry?: () => void;
  /**
   * @example <ErrorState description="利润数据加载失败" errorCode="PROFIT_500" onRetry={reload} />
   */
}

/* =====================================================================
 * 21. NoPermissionState
 * ===================================================================== */
export interface NoPermissionStateProps {
  /** 所需权限码。@default undefined */
  requiredPermission?: PermissionKey;
  /** 说明（所需权限/联系管理员）。@default '您没有查看该内容的权限' */
  description?: string;
  /** 返回回调。@default undefined */
  onBack?: () => void;
  /**
   * @example <NoPermissionState requiredPermission="profit.field.view" onBack={goBack} />
   */
}
