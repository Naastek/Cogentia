---
title: "Component Spec｜零售部门业务运营系统 Retail Business OS"
version: "1.0"
note: "可复用组件契约。所有组件只引用 02-design-tokens.md 的 token；页面只能组合组件，不得自造同类实现。"
pseudocode: "示例伪代码用 React/TSX 风格表达 props 与结构，非最终实现。"
---

# Component Spec｜Retail Business OS

> 组件分三层：**基础原子**（MoneyText…）→ **复合组件**（DataTable、DetailDrawer…）→ **业务组件**（ProfitWaterfall、ImportWizard、AttributionEditor…）。
> 每个组件统一描述：用途 / 场景 / 视觉结构 / 状态 / 交互 / Props / 禁用法 / 伪代码。
> 全局约束：所有颜色/间距/字号引用 token；所有交互态（hover/focus/disabled/loading）必备；所有组件支持 `data-testid`。

---

## 目录

1. [布局骨架](#a-布局骨架) — AppShell · Sidebar · Topbar · PageHeader
2. [数据展示](#b-数据展示) — KpiCard · DataTable · FilterBar
3. [值原子](#c-值原子) — StatusBadge · MoneyText · PercentText · DateText · QuantityText
4. [浮层](#d-浮层) — DetailDrawer · ConfirmDialog · Tabs
5. [版本与差异](#e-版本与差异) — VersionTimeline · ChangeDiffPanel · AuditLogTimeline
6. [业务组件](#f-业务组件) — ProfitWaterfall · ImportWizard · AttributionEditor · CommissionRuleEditor · PermissionMatrix
7. [状态占位](#g-状态占位) — EmptyState · LoadingSkeleton · ErrorState · NoPermissionState

---

## A. 布局骨架

### Component: AppShell

**用途**：系统整体框架，承载 Topbar + Sidebar + 内容区 + 全局抽屉/弹窗挂载点。
**场景**：所有已登录页面的最外层容器，全站唯一。
**视觉结构**：左侧 Sidebar（可折叠）+ 顶部 Topbar + 右侧主内容滚动区；抽屉/弹窗/toast 挂在 shell 级 portal。
**状态**：sidebar 展开 / 折叠；内容区 loading（路由切换骨架）；全局月结状态条常驻。
**交互**：折叠侧栏；中心切换；保留滚动位置（禁用 scrollIntoView）。
**Props**：
```ts
{ user: User; activeCenter: CenterId; navModel: NavCenter[];
  monthClose: MonthCloseStatus; collapsed?: boolean; onCollapse?: () => void;
  children: ReactNode }
```
**不应该怎么使用**：✗ 在 AppShell 外再包一层自定义页头；✗ 页面自己实现侧栏/顶栏。
**伪代码**：
```tsx
<AppShell user={me} activeCenter="profit" navModel={NAV} monthClose={close}>
  <RouterOutlet/>
</AppShell>
```

### Component: Sidebar

**用途**：11 中心 + 二级页导航。
**场景**：AppShell 左侧固定。
**视觉结构**：顶部 logo/系统名；中心列表（图标+名+异常计数 Badge）；展开后显示二级页；底部折叠按钮。宽度/折叠宽取 token。
**状态**：展开/折叠；中心激活（`brand.primary` 高亮 + 左 accent 条）；二级页激活；异常计数 Badge（danger/warning）；无权限中心隐藏。
**交互**：点击中心展开二级；hover 折叠态弹出二级浮层；激活态持久化。
**Props**：`{ centers: NavCenter[]; activeCenter; activePage; collapsed; permissions: PermissionSet }`
**禁用法**：✗ 超过 11 个顶级中心；✗ 把操作按钮塞进侧栏。
```tsx
<Sidebar centers={NAV} activeCenter="profit" activePage="profit-dashboard"
         collapsed={false} permissions={perm}/>
```

### Component: Topbar

**用途**：全局上下文条——系统名/中心面包屑、月结状态、全局搜索、角色、用户菜单。
**场景**：AppShell 顶部固定。
**视觉结构**：左中心切换/面包屑；中部全局搜索（可选）；右侧 **月结状态卡片**（MUST 常驻）+ 预警入口 + 角色标识 + 用户头像菜单。
**状态**：月结状态随状态流变色（pending/locked…）；预警计数。
**交互**：点月结状态卡片 → 跳月结中心；点预警 → 预警中心；用户菜单（切角色仅管理员）。
**Props**：`{ monthClose: MonthCloseStatus; alerts: AlertSummary; user; onJumpMonthClose; onJumpAlerts }`
**禁用法**：✗ 把页面级操作放 Topbar；✗ 隐藏月结状态。
```tsx
<Topbar monthClose={{month:'2026-05', status:'locked'}} alerts={{danger:3,warning:7}} user={me}/>
```

### Component: PageHeader

**用途**：页面标题区——面包屑、标题、对象状态、主操作、Tab。
**场景**：每个页面内容区顶部第一块（MUST）。
**视觉结构**：面包屑 → 标题（+ 对象 StatusBadge + 锁标记）→ 右侧主操作按钮组 → 下方可挂 Tabs / 口径说明标签。
**状态**：含锁定标记（月结锁）；只读态（高层查看者隐藏写操作）；带 1 个主操作 + ≤2 次操作 + 更多菜单。
**交互**：主操作触发；权限不足按钮禁用/隐藏（走 Can）。
**Props**：
```ts
{ breadcrumbs: Crumb[]; title: string; status?: StatusValue; locked?: boolean;
  primaryAction?: Action; secondaryActions?: Action[]; tabs?: TabModel; meta?: ReactNode }
```
**禁用法**：✗ 一个页面放 >1 个主操作；✗ 标题区堆 KPI（KPI 用 KpiCard 区）。
```tsx
<PageHeader breadcrumbs={[{label:'产品中心'}]} title="无线充电器 Pro"
  status="已上市" primaryAction={{label:'编辑',onClick}} tabs={tabs}/>
```

---

## B. 数据展示

### Component: KpiCard

**用途**：展示销售额、毛利、库存预警、提成等关键指标（结论先行）。
**场景**：工作台、利润看板、业绩看板、对象详情页顶部 KPI 区。
**视觉结构**：标签（`card.label`）→ 主数值（`card.kpi` 等宽数字）→ 同环比趋势（PercentText + 箭头）→ 可选迷你趋势线/状态角标。
**状态**：`normal / loading（骨架）/ warning / danger / noData(—)`；可点击（钻取）。
**交互**：点击钻取到明细；hover 显示口径 tooltip。
**Props**：
```ts
{ title: string; value: number|string; unit?: string;
  trend?: { value:number; direction:'up'|'down'|'flat'; label?:string };
  status?: 'normal'|'warning'|'danger'; loading?: boolean;
  format?: 'money'|'percent'|'quantity'|'number'; onClick?: () => void }
```
**禁用法**：✗ 一卡塞多个不同口径数字；✗ 用大数缩写后还要求精确对账；✗ 无数据显示 0。
```tsx
<KpiCard title="渠道贡献利润" value={1283400} format="money"
  trend={{value:12.4,direction:'up'}} status="normal" onClick={drill}/>
```

### Component: DataTable

**用途**：系统唯一数据表实现，承载所有业务列表。
**场景**：Product/Sales Unit/报价/销售明细/库存流水/月结校正等所有列表。
**视觉结构**：表头（sticky，`surface.header`）+ 行（密度可调）+ 冻结左首列/右操作列 + 行选择列 + 分页/虚拟滚动 + 工具条（密度切换、列显隐、导出）。默认非数字列居中；`money / percent / quantity` 或实际值为 `number` 的列右对齐并使用等宽数字。
**行操作按钮**：`查看 / 详情 / 编辑 / 停用 / 启用 / 删除` 必须使用图标 + 两字文案 + 可见按钮边界；危险操作可用 danger 色，但不得与无边框 ghost 按钮混排。
**状态**：`loading（骨架行）/ empty / error / no-permission / 正常`；行态 hover/selected/disabled；行级状态左 accent 条。
**交互**：排序、筛选（配 FilterBar）、列显隐+持久化、密度切换、行选择+批量条、行点击→抽屉/详情、导出（受权限）、≥1000 行虚拟滚动。
**Props**：
```ts
{ columns: Column<T>[]; rows: T[]; rowKey: keyof T;
  density?: 'comfortable'|'standard'|'compact';
  sort?: SortState; onSortChange?; selection?: SelectionState; onSelectionChange?;
  pagination?: PageState | { mode:'virtual' };
  loading?: boolean; error?: ErrorInfo; emptyState?: EmptyStateProps;
  frozenLeft?: number; frozenRight?: number; rowStatus?: (row:T)=>StatusValue;
  toolbar?: { densityToggle?:boolean; columnToggle?:boolean; export?:ExportConfig };
  onRowClick?: (row:T)=>void; permission?: PermissionContext }
```
Column 定义：
```ts
{ key; title; width?; align?:'left'|'right'|'center'; frozen?:boolean;
  sortable?:boolean; render?:(row)=>ReactNode; type?:'money'|'percent'|'date'|'quantity'|'status'|'text';
  sensitive?:boolean /* 受字段权限脱敏 */ }
```
**禁用法**：✗ 页面手写 `<table>`；✗ 页面级重复配置 `align`；✗ 数字列直接字符串拼接（用值原子）；✗ 整行染底表状态；✗ 一次性渲染万行。
```tsx
<DataTable columns={cols} rows={quotes} rowKey="id" density="standard"
  frozenLeft={1} frozenRight={1} rowStatus={r=>r.belowFloor?'danger':'active'}
  toolbar={{densityToggle:true,columnToggle:true,export:{scope:'channel_quotes'}}}
  onRowClick={openDrawer}/>
```

### Component: FilterBar

**用途**：列表高级筛选，与 DataTable 配套。
**场景**：所有带筛选的列表页（报价、销售明细、利润看板、月结校正…）。
**视觉结构**：横排筛选控件（下拉/多选/日期范围/搜索）+ 已选条件 chips + 重置/保存视图。超出换行或收进"更多筛选"。
**状态**：默认/已应用（chips 可见）/ 加载选项中；保存的筛选视图。
**交互**：改动即时或"应用"触发（可配）；chips 单删；重置；保存为视图（按用户+页面持久化）。
**Props**：
```ts
{ filters: FilterDef[]; value: FilterValue; onChange:(v)=>void;
  mode?: 'instant'|'apply'; savedViews?: SavedView[]; onSaveView?; quickSearch?: boolean }
```
**禁用法**：✗ 把筛选做成隐藏的高级面板让用户找不到；✗ 筛选项 >7 个还全平铺。
```tsx
<FilterBar filters={[{key:'channel',type:'select',options},{key:'date',type:'dateRange'}]}
  value={f} onChange={setF} mode="apply" quickSearch/>
```

---

## C. 值原子

> 共性：右对齐（数字类）、等宽数字、脱敏支持（`sensitive` → `••••`）、空值 `—`、tooltip 显示完整/口径。禁止页面手写格式化。

### Component: StatusBadge
**用途**：表达所有业务状态。**场景**：表格状态列、PageHeader、卡片角标。
**视觉结构**：圆点 + 文字标签（+ 关键状态图标）；色取 `businessStatusMap` → status token。
**状态**：8 语义（active/success/pending/warning/danger/locked/disabled/archived）；尺寸 sm/md。
**交互**：可选 tooltip 说明；不可点（除非传 onClick 用于筛选）。
**Props**：`{ status: BusinessStatus | StatusSemantic; label?: string; size?:'sm'|'md'; withIcon?:boolean }`
**禁用法**：✗ 自定义颜色；✗ 仅圆点无文字；✗ 用品牌主色当状态。
```tsx
<StatusBadge status="已锁账" withIcon/> // → locked 语义 + 锁图标
```

### Component: MoneyText
**用途**：统一金额展示。**场景**：所有金额。
**视觉结构**：`¥1,234.00`，等宽右对齐；负数红色带负号；脱敏 `¥••••`；空 `—`。
**Props**：`{ value:number|null; currency?:'CNY'; precision?:0|2; colored?:boolean; sensitive?:boolean; abbreviate?:boolean }`
**禁用法**：✗ 明细表 `abbreviate`；✗ 用 0 冒充无数据；✗ 手写千分位。
```tsx
<MoneyText value={-1280.5} colored/> // -¥1,280.50（红）
```

### Component: PercentText
**用途**：百分比/比率/趋势。
**视觉结构**：`12.4%`，1 位小数；趋势带方向箭头与涨跌色；占比为中性色。
**Props**：`{ value:number|null; precision?:number; kind?:'ratio'|'trend'; sensitive?:boolean }`
**禁用法**：✗ 占比也染涨跌色；✗ 混淆增长率与占比。
```tsx
<PercentText value={12.4} kind="trend"/> // ↑12.4%（绿）
```

### Component: DateText
**用途**：统一日期/区间/相对时间。
**视觉结构**：`YYYY-MM-DD` / `…HH:mm` / `2026-01-01 ~ 至今`；相对时间 hover 显绝对。
**Props**：`{ value:string|null; format?:'date'|'datetime'|'relative'; range?:[string,string|null] }`
**禁用法**：✗ 业务关键时间用相对时间不带绝对 tooltip。
```tsx
<DateText range={['2026-01-01', null]}/> // 2026-01-01 ~ 至今
```

### Component: QuantityText
**用途**：数量展示（库存、发货、退货）。
**视觉结构**：整数千分位 + 单位；负数（出库/退货）标记；预警量 warning 色。
**Props**：`{ value:number|null; unit?:string; signed?:boolean; warn?:boolean; sensitive?:boolean }`
**禁用法**：✗ 数量带 2 位无意义小数；✗ 缺货不预警上色。
```tsx
<QuantityText value={48} unit="件" warn/> 
```

---

## D. 浮层

### Component: DetailDrawer
**用途**：保留列表上下文查看/轻编辑单条记录。**场景**：报价详情、Sales Unit 速览、版本详情、异常行详情。
**视觉结构**：右侧覆盖，宽 `drawer.width.md/lg`，头（标题+状态+关闭）+ Tab/分段内容 + 底部操作条；阴影 `drawer`。
**状态**：loading/empty/error/no-permission；可堆叠 ≤2 层；只读态。
**交互**：Esc 关闭、点遮罩关闭（可禁）、底部操作（保存/作废，受权限与锁定）。
**Props**：`{ open; title; status?; tabs?:TabModel; footerActions?:Action[]; width?:'md'|'lg'; level?:1|2; loading?; error?; onClose }`
**禁用法**：✗ 承载多步流程/KPI 看板；✗ 嵌套 >2 层；✗ 在抽屉里再开弹窗再开抽屉。
```tsx
<DetailDrawer open title="报价 Q-2026-0481" status="已生效"
  footerActions={[{label:'作废',danger:true,perm:'quote.void'}]} onClose={close}>
  <QuoteDetail/>
</DetailDrawer>
```

### Component: ConfirmDialog
**用途**：关键/风险操作确认。**场景**：锁账、反结账、作废、删 API Key、敏感导出。
**视觉结构**：居中模态，图标+标题+影响说明（影响行数/不可逆提示）+ 取消/确认；高风险加文字键入确认。
**状态**：default/loading（确认中）/error；风险级别 normal/danger。
**交互**：Enter 确认（非高风险）、Esc 取消；高风险需键入指定文字才启用确认；写日志。
**Props**：`{ open; title; description?; risk?:'normal'|'danger'; confirmText?; requireTyping?:string; loading?; onConfirm; onCancel }`
**禁用法**：✗ 承载长表单；✗ 叠 >2 层；✗ 高风险操作无影响说明。
```tsx
<ConfirmDialog open title="锁定 2026-05 月结" risk="danger"
  description="锁账后该月数据不可直接修改，仅可反结账。" requireTyping="LOCK"
  onConfirm={lock} onCancel={close}/>
```

### Component: Tabs
**用途**：对象详情/页面内分段。**场景**：Product 详情、Sales Unit 详情、抽屉内分段。
**视觉结构**：下划线式 Tab 条（激活 `brand.primary`）；可带计数 Badge；可滚动。
**状态**：激活/禁用/带计数/懒加载内容。
**交互**：切换不丢失页面滚动；URL 同步（query）；禁用 Tab 带 tooltip。
**Props**：`{ items:{key,label,count?,disabled?}[]; active; onChange; syncUrl?:boolean }`
**禁用法**：✗ 用 Tab 隐藏本应同屏对比的关键数据；✗ Tab >7 个。
```tsx
<Tabs items={[{key:'cost',label:'BOM成本',count:6},{key:'price',label:'价格体系'}]} active={t} onChange={setT} syncUrl/>
```

---

## E. 版本与差异

### Component: VersionTimeline
**用途**：成本/价格/报价/组合/提成规则的版本历史。**场景**：BOM 成本史、价格体系、报价版本、Sales Unit 组件版本、提成规则。
**视觉结构**：竖向时间线，倒序；每节点：版本号 + 生效区间(DateText) + StatusBadge + 变更原因 + 创建人/确认人 + 时间；当前生效高亮置顶。
**状态**：节点状态（active/pending/archived）；可展开看快照字段；可选两版本对比触发 ChangeDiffPanel。
**交互**：点节点 → 详情/抽屉；选两节点 → 对比；当前版本锚点。
**Props**：`{ versions: VersionNode[]; currentId; onSelect?; comparable?:boolean; onCompare?:(a,b)=>void }`
**禁用法**：✗ 提供编辑历史版本入口（只增不改）；✗ 时间正序埋没当前版本。
```tsx
<VersionTimeline versions={costVersions} currentId="cv-12" comparable onCompare={diff}/>
```

### Component: ChangeDiffPanel
**用途**：字段级差异对比（月结校正、版本对比）。**场景**：月结差异报告、相邻版本对比、调整记录。
**视觉结构**：表格式 `字段 | 原始值 | 校正/新值 | 差异 | 原因`；差异非零行高亮；金额用 MoneyText 着色。
**状态**：无差异（空态"无变化"）/有差异；loading。
**交互**：仅展示；可筛"只看有差异"；可导出。
**Props**：`{ rows: DiffRow[]; valueType?:'money'|'quantity'|'percent'|'text'; onlyChanged?:boolean }`
**禁用法**：✗ 只显示新值不显原值；✗ 差异不标方向/颜色。
```tsx
<ChangeDiffPanel rows={diffRows} valueType="money" onlyChanged/>
```

### Component: AuditLogTimeline
**用途**：关键操作审计留痕。**场景**：对象操作日志入口、系统操作日志、API 调用日志、导出记录。
**视觉结构**：时间线/表混合：时间 + 操作人(角色) + 动作 + 对象 + 前后值摘要 + 来源(页面/API/导入)。
**状态**：loading/empty/error；可筛选（人/动作/时间）。
**交互**：展开看详情；筛选；不可编辑/删除（审计不可变）。
**Props**：`{ entries: AuditEntry[]; filters?; onLoadMore?; loading? }`
**禁用法**：✗ 提供删除/编辑日志入口；✗ 缺操作人/时间。
```tsx
<AuditLogTimeline entries={logs} onLoadMore={next}/>
```

---

## F. 业务组件

### Component: ProfitWaterfall
**用途**：利润链路瀑布图（系统一等公民）。**场景**：利润与费用看板、达人利润看板、渠道贡献利润报表。
**视觉结构**：瀑布柱：`销售额 →(-退款) 净销售额 →(-BOM成本) 商品毛利 →(-快递) 履约后利润 →(-平台佣金/达人佣金/投流/提成/其他) 渠道贡献利润`；扣减段红、小计段深蓝灰、起止蓝；每段标绝对值 + 占销售额%。顶部挂"经营利润估算 ≠ 财务净利润"口径标签。
**状态**：loading（骨架）/empty/error；可切换金额/占比；可下钻。
**交互**：hover 段显明细 tooltip；点段 → 钻取对应费用/明细表（带筛选）。
**Props**：
```ts
{ steps: WaterfallStep[]; baseForPercent?: 'revenue'; mode?:'amount'|'percent';
  caliperNote?: string; onStepClick?:(step)=>void; loading?; error? }
// WaterfallStep: { key; label; type:'total'|'decrease'|'subtotal'; value:number }
```
**禁用法**：✗ 用饼图替代；✗ 扣减不上红色；✗ 省略口径标签把贡献利润等同净利润。
```tsx
<ProfitWaterfall steps={profitSteps} mode="amount"
  caliperNote="渠道贡献利润为经营估算，≠ 财务净利润" onStepClick={drill}/>
```

### Component: ImportWizard
**用途**：销售数据/快递账单等多步导入向导。**场景**：销售数据导入页、快递成本导入、提成数据准备。
**视觉结构**：独立全屏页，步骤条 `上传 → 字段映射 → 校验/匹配 → 异常处理 → 确认入账`；每步主区 + 底部上一步/下一步/确认。
**状态**：各步 loading/error；映射未完成阻断；校验结果（匹配/未匹配/重复/金额异常分类计数）；异常进异常池；入账二次确认。
**交互**：拖拽上传；保存/复用导入模板；未匹配编码进异常池可挂起；重复订单阻止入账；销售助理确认入账（写批次+日志）。
**Props**：
```ts
{ templates: ImportTemplate[]; onUpload; mappingSchema: FieldMap[];
  validators: Validator[]; onResolveAnomaly; onConfirm; batchMeta?: ImportBatch }
```
**禁用法**：✗ 塞进抽屉/弹窗；✗ 静默修正/丢弃异常行；✗ 不保留原始文件与映射。
```tsx
<ImportWizard templates={tpls} mappingSchema={schema} validators={vs}
  onConfirm={commitBatch}/>
```

### Component: AttributionEditor
**用途**：业绩归属编辑（单人/多人按比例）。**场景**：业绩归属管理、销售明细归属、月结业绩校正。
**视觉结构**：归属人列表行：人员(角色) + 归属比例% + 归属金额(MoneyText 自动算) + 删除；底部"添加归属人"+ 比例合计校验条（必须=100%）。
**状态**：合计≠100% 报错（danger）；月结锁定后只读，改动走调整记录；loading/保存中。
**交互**：增删归属人、调比例自动算金额、合计校验、锁后只读提示；保存写归属版本+日志。
**Props**：
```ts
{ totalAmount:number; attributions: Attribution[]; eligibleUsers: User[];
  locked?:boolean; onChange:(list)=>void; requireSumTo?:100 }
// Attribution: { userId; role; ratio; amount? }
```
**禁用法**：✗ 允许合计≠100% 直接保存；✗ 锁账后静默改归属。
```tsx
<AttributionEditor totalAmount={50000} attributions={attrs}
  eligibleUsers={salesPeople} locked={closed} onChange={setAttrs}/>
```

### Component: CommissionRuleEditor
**用途**：提成规则配置（比例/阶梯/基数/生效时间，版本化）。**场景**：提成规则管理、达人佣金规则。
**视觉结构**：基数选择（净销售额/毛利/渠道贡献利润）+ 计算方式（固定比例/阶梯表/固定费用+CPS/平台托管）+ 阶梯编辑表（区间→费率）+ 生效区间 + 适用对象（角色/人员/达人）。
**状态**：草稿/待确认/已生效/已失效；编辑生成新版本（不改历史）；校验阶梯连续不重叠。
**交互**：增删阶梯行、切基数、设生效时间、保存为新版本、提交确认；低于底价类规则联动风险提示。
**Props**：
```ts
{ rule: CommissionRule; mode:'create'|'newVersion'|'view';
  bases: ('net_sales'|'gross_profit'|'channel_profit')[];
  models: CommissionModel[]; onSaveVersion; effectiveFrom }
```
**禁用法**：✗ 原地改已生效规则影响历史；✗ 阶梯区间重叠/断档不校验。
```tsx
<CommissionRuleEditor rule={draft} mode="newVersion"
  bases={['net_sales','gross_profit','channel_profit']} onSaveVersion={save}/>
```

### Component: PermissionMatrix
**用途**：角色 × 权限层 矩阵配置。**场景**：用户角色权限页、角色管理。
**视觉结构**：行=角色或资源，列=9 权限层（页面查看/字段查看/新增/编辑/作废/审批/Excel导出/API导出/系统管理）；勾选格；冻结行首列首。
**状态**：勾选/未勾选/继承/禁用（不可授予）；变更高亮未保存；只读（无系统管理权限）。
**交互**：勾选切换、批量行/列、保存写日志、危险权限（API/导出/审批）二次确认。
**Props**：`{ roles: Role[]; permissionLayers: PermLayer[]; matrix: PermMatrix; readonly?; onChange; onSave }`
**禁用法**：✗ 把字段级敏感权限和页面查看混为一格；✗ 改权限不留日志。
```tsx
<PermissionMatrix roles={roles} permissionLayers={LAYERS} matrix={m} onSave={save}/>
```

---

## G. 状态占位

> 四态统一规格：居中、线性图标（非插画）、主文案 + 辅助说明 + 可选操作。禁止大插画/emoji。

### Component: EmptyState
**用途**：无数据。**场景**：列表空、筛选无结果、暂无版本。
**视觉结构**：线性图标 + 主文案 + 说明 + 可选主操作（如"新增 Product"/"清除筛选"）。
**Props**：`{ icon?; title; description?; action?:Action; variant?:'noData'|'noResult' }`
**禁用法**：✗ 用 0/空表格冒充；✗ 大插画。
```tsx
<EmptyState variant="noResult" title="无匹配报价" action={{label:'清除筛选',onClick}}/>
```

### Component: LoadingSkeleton
**用途**：加载占位，保持布局稳定。**场景**：表格行、KPI、看板、抽屉内容。
**视觉结构**：与目标同形的灰块骨架，轻微 shimmer（`motion.skeleton`）。
**Props**：`{ variant:'table'|'kpi'|'chart'|'detail'; rows?:number }`
**禁用法**：✗ 用全屏 spinner 替代区域骨架；✗ 加载时布局跳动。
```tsx
<LoadingSkeleton variant="table" rows={8}/>
```

### Component: ErrorState
**用途**：加载/操作失败。**场景**：接口失败、计算失败。
**视觉结构**：危险线性图标 + 失败原因 + 重试按钮 + （可选）错误码/复制。
**Props**：`{ title?; description?; errorCode?; onRetry?:()=>void }`
**禁用法**：✗ 只显示 "出错了" 无重试/原因；✗ 用 toast 替代区域错误态。
```tsx
<ErrorState description="利润数据加载失败" errorCode="PROFIT_500" onRetry={reload}/>
```

### Component: NoPermissionState
**用途**：无页面/对象访问权限。**场景**：直达无权限 URL、无字段权限区块。
**视觉结构**：锁线性图标 + "无权限查看" + 说明（所需权限/联系管理员）+ 返回。
**Props**：`{ requiredPermission?; description?; onBack?:()=>void }`
**禁用法**：✗ 跳 404 掩盖权限问题；✗ 敏感字段直接明文兜底。
```tsx
<NoPermissionState requiredPermission="profit.field.view" onBack={goBack}/>
```

---

## H. 组件落地通用约束

1. 所有组件 props 中的颜色/尺寸只接受 token 引用或语义枚举，不接受裸 hex/px（图表数据除外）。
2. 所有可写组件接受 `permission` / `locked` 上下文，并据 §09/§11 契约自动降级（脱敏/禁用/只读）。
3. 所有组件四态（loading/empty/error/no-permission）必须可达，不允许"只做正常态"。
4. 值原子（Money/Percent/Date/Quantity/Status）是格式化唯一出口，复合组件内部也必须调用它们。
5. 组件 API 变更需同步更新本文件版本号。
