---
title: "Codex Implementation Brief｜Design System + 3 样板页落地"
version: "1.0"
audience: "Codex（在现有前端项目内执行）"
depends_on: ["01-design-contract.md", "02-design-tokens.md", "03-component-spec.md", "04-page-specs.md", "06-sample-pages-deep-spec.md"]
format: "可直接执行的任务列表（按依赖顺序，逐 TASK 验收）"
---

# Codex Implementation Brief

> 目标：在现有前端项目中落地 **Design System** + **3 个样板页**（Product 详情 / 渠道报价管理 / 利润与费用看板）。
> 执行约定：**严格按 TASK 顺序**，每个 TASK 完成即自检其 DoD（Definition of Done）。技术栈假设 React + TypeScript；若现有项目用别的栈，仅替换语法，目录与契约不变。
> 输入文件即上方 `depends_on`。**禁止照图复刻**——一切以 tokens + 组件契约 + 页面契约为准。

---

## 0. 执行总览（依赖顺序）

```text
M0 目录与基建  →  M1 Tokens  →  M2 基础组件(值原子→复合→layout)
→  M3 业务组件  →  M4 backend seed & 类型  →  M5 三样板页  →  M6 联动&验收
```
不要跳阶段。M5 页面依赖 M2/M3 组件与 M4 backend seed；任何页面里出现"临时内联组件"判定为不合格。

---

## 1. 推荐目录结构（M0）

**TASK-M0-1**：创建目录骨架（已存在则对齐，不删现有业务代码）。
```text
src/
├── design-system/
│   ├── tokens/        { tokens.json, tokens.css, tokens.ts, status-map.ts }
│   ├── primitives/    { MoneyText, PercentText, DateText, QuantityText, StatusBadge }
│   ├── components/    { DataTable, FilterBar, KpiCard, DetailDrawer, ConfirmDialog, Tabs,
│   │                    VersionTimeline, ChangeDiffPanel, AuditLogTimeline,
│   │                    EmptyState, LoadingSkeleton, ErrorState, NoPermissionState }
│   ├── layout/        { AppShell, Sidebar, Topbar, PageHeader }
│   └── index.ts
├── business-components/ { ProfitWaterfall, ImportWizard, AttributionEditor,
│                          CommissionRuleEditor, PermissionMatrix }
├── features/
│   ├── product/        { ProductDetailPage.tsx, tabs/* }
│   ├── sales-ops/      { ChannelQuotePage.tsx }
│   └── profit/         { ProfitDashboardPage.tsx }
├── lib/
│   ├── permission/     { Can.tsx, usePermission.ts, mask.ts }
│   ├── month-close/    { useMonthCloseLock.ts }
│   └── api-client/     { client.ts, endpoints.ts }   // 对齐 PRD §8
├── backend seed/               { data/*, handlers/*, seed.ts }
└── types/              { product.ts, salesUnit.ts, quote.ts, profit.ts, common.ts }
```
**DoD**：目录创建；`design-system/index.ts` 占位导出；TS 路径别名 `@ds`、`@bc`、`@lib`、`@backend seed`、`@types` 配好。

**TASK-M0-2**：加 lint 守卫（关键）。
- 规则：`features/**` 与 `**/*Page.tsx` 内禁止裸 `#hex`、禁止裸 `<table`、禁止 `toLocaleString(`、禁止内联 `style={{color:...}}` 写颜色。
- **DoD**：CI 跑 lint，违规即 fail（见 §10 禁止事项映射）。

---

## 2. 第一步要创建哪些 Token 文件（M1）

**TASK-M1-1**：`design-system/tokens/tokens.json` —— 从 `02-design-tokens.md` **逐字落地**所有分组：`color`(含 brand/bg/surface/text/border/focus) · `color.status.canonical`(8 态 fg/bg/dot) · `color.value`(money 正负 + trend) · `font`(family/size/weight/line + type.role) · `space` · `radius` · `shadow` · `border` · `z` · `table.density` + `table.part` · `chart`(categorical/sequential/waterfall) · `motion`。
- **DoD**：JSON 校验通过；与 tokens 文档值一一对应（含 ProfitWaterfall 专用色）。

**TASK-M1-2**：`tokens.css` —— 生成 `:root { --color-...; --space-...; ... }` CSS 变量；状态色生成 `--status-{name}-{fg|bg|dot}`。
- **DoD**：全部 token 有对应 CSS 变量；组件只用 `var(--…)`。

**TASK-M1-3**：`tokens.ts` —— 导出类型化常量对象（供 JS 逻辑/图表配色引用）+ 类型 `type StatusSemantic = 'active'|'success'|'pending'|'warning'|'danger'|'locked'|'disabled'|'archived'`。
- **DoD**：`import { tokens } from '@ds/tokens'` 类型安全。

**TASK-M1-4**：`status-map.ts` —— 实现 `businessStatusMap`（中文业务状态 → StatusSemantic）+ `resolveStatus(business: string): StatusSemantic`，未知值回退 `archived` 并 console.warn。
- **DoD**：覆盖 `02-design-tokens.md §10` 全部映射；单测通过。

---

## 3. 第一批基础组件（M2）

> 顺序：值原子 → 复合 → layout。每个组件目录含 `Component.tsx` + `*.types.ts` + `*.stories.tsx`（四态/边界 demo）。

**TASK-M2-1 值原子**（5 个）
- `MoneyText`（千分位、2 位、负数 `value.money.negative`、`sensitive→¥••••`、空 `—`、等宽右对齐、`abbreviate` 仅 KPI）
- `PercentText`（1 位、`kind:'ratio'|'trend'`、trend 带方向色与箭头）
- `DateText`（date/datetime/relative/range，relative 带绝对 tooltip）
- `QuantityText`（千分位+单位、负数标记、`warn` 上 warning 色）
- `StatusBadge`（用 `resolveStatus`，圆点+文字标签[+图标]，禁自定义色）
- **DoD**：格式化逻辑只此一处；每个含正常/空/脱敏 story。

**TASK-M2-2 复合组件**
- `DataTable`（系统唯一表格）：列排序 / 受控筛选钩子 / 列显隐+按用户页面持久化 / 三档密度 / 冻结左右 / 行选择+批量条 / 分页或 `mode:'virtual'`(≥1000 行) / `rowStatus` 左状态条 / `sensitive` 列脱敏 / 内建四态。非数字列默认居中；数字列自动套值原子、等宽并右对齐。
- `FilterBar`（控件 + chips + 重置 + 保存视图 + quickSearch；`mode:'instant'|'apply'`）
- `KpiCard`（label/value/trend/status/loading/format/onClick；noData→`—`）
- `DetailDrawer`（右抽屉，width md/lg，level≤2，Esc 关闭，footerActions 受权限/锁定）
- `ConfirmDialog`（risk normal/danger，requireTyping，loading，写日志回调）
- `Tabs`（下划线式，count badge，syncUrl）
- `VersionTimeline`（倒序，当前高亮置顶，节点状态 Badge，comparable→ChangeDiffPanel）
- `ChangeDiffPanel`（字段|原值|新值|差异|原因，差异行高亮，onlyChanged）
- `AuditLogTimeline`（不可编辑/删除，可筛选，loadMore）
- **DoD**：DataTable 四态 + 冻结 + 虚拟滚动 demo 通过；其余组件四态可达。

**TASK-M2-3 四态占位 + 骨架**
- `EmptyState`(noData/noResult) · `LoadingSkeleton`(table/kpi/chart/detail) · `ErrorState`(onRetry) · `NoPermissionState`(requiredPermission)
- **DoD**：线性图标，无插画/emoji；可被任意数据组件复用。

**TASK-M2-4 layout**
- `AppShell`(Topbar+Sidebar+content portal) · `Sidebar`(11 中心，权限过滤，异常计数 badge，可折叠) · `Topbar`(月结状态条常驻 + 预警入口 + 用户菜单) · `PageHeader`(面包屑/标题/status/locked/主操作≤1+次操作/tabs/meta)
- **DoD**：AppShell 内放占位页可整体渲染；侧栏按权限隐藏中心。

**TASK-M2-5 权限/锁定基建**（lib）
- `Can`（`<Can permission="...">`）、`usePermission`、`mask.ts`（脱敏工具）、`useMonthCloseLock`（返回 `{locked, reason}`）。
- **DoD**：组件层统一消费，页面不写散落 if。

---

## 4. 第一批业务组件（M3）

> 样板页只强依赖前 2 个；后 3 个可与 M5 并行或稍后。

**TASK-M3-1 `ProfitWaterfall`**（利润看板必需）
- props `steps[](total/decrease/subtotal)` · `mode:'amount'|'percent'` · `caliperNote`(常驻标签) · `onStepClick`(下钻) · 四态。
- 视觉：扣减红、小计深蓝灰、起止蓝、每段标绝对值+占销售额%；用 `chart.waterfall.*`。
- **DoD**：传入 §6.3.11 backend seed 的 12 段正确渲染；段点击回调有效。

**TASK-M3-2 `ImportWizard`**（销售导入用，样板页非必需，列入第一批）
- 5 步：上传→映射→校验匹配→异常处理→确认入账；异常进池不静默丢弃；全屏非抽屉。
- **DoD**：步骤可前进/回退，映射未完成阻断。

**TASK-M3-3** `AttributionEditor` / `CommissionRuleEditor` / `PermissionMatrix`
- 按 `03-component-spec.md §F`：归属合计=100% 校验、规则版本化、9 层权限矩阵。
- **DoD**：各自核心校验生效（合计/阶梯不重叠/敏感权限二次确认）。

---

## 5. Backend Seed Data 的结构（M4）

**TASK-M4-1 类型**：`types/*` 对齐 PRD §6 数据模型（products / product_cost_versions / product_price_versions / sales_units / channel_quotes / channel_quote_versions / profit_snapshots / expense_ledger …）。

**TASK-M4-2 api-client**：`lib/api-client` 按 PRD §8 定义只读接口签名（`getProduct`, `listProductCostVersions`, `listChannelQuotes`, `getProfitSummary` …），实现层可换（backend seed/Real 同签名）。

**TASK-M4-3 API handlers + seed**（用 API 或等价）：
- `backend seed/seed.ts` 构造**关系一致的一条纵切片**：
```text
Product P-10293 (无线充电器 Pro)
  → cost_versions CV-12(生效)/CV-11(失效)
  → price_version v4 (floor 79)
  → SalesUnit SU-001 (P-10293 ×1)
      → channel_quote Q-2026-0481 (抖音/达人@小美/618, 69元, below_floor)
      → profit 抖音维度
```
- 数据值直接采用 `06-sample-pages-deep-spec.md` 各页 backend seed JSON。
- 覆盖四态：正常 / 空（`P-EMPTY`）/ 错误（`P-ERR`→500）/ 无权限（角色 `viewer-no-field`→脱敏）。
- **DoD**：3 个样板页用 seed 可真实联动跳转（Product→SU→报价→利润）。

**backend seed 结构约定**：
```ts
// backend seed/handlers/product.ts 形态
http.get('/openapi/v1/products/:id', ({params}) => {
  if (params.id === 'P-ERR') return HttpResponse.json({code:'PROFIT_500'}, {status:500});
  if (params.id === 'P-EMPTY') return HttpResponse.json({ ...emptyProduct });
  return HttpResponse.json(seed.product);
});
```

---

## 6. Product 详情页实现任务（M5-A）

参 `06-sample-pages-deep-spec.md §1`。
- **TASK-A1** 路由 `features/product/ProductDetailPage.tsx` 注册产品中心，`?tab=` 同步。
- **TASK-A2** `PageHeader`：标题=产品名+code，status=lifecycle，主操作"编辑"(`<Can permission="product.edit">`)，更多▾(停用/归档→ConfirmDialog)。
- **TASK-A3** KPI 区 5× `KpiCard`（成本/底价/库存/销量/毛利），sensitive 经 `usePermission('product.field.view')` 脱敏。
- **TASK-A4** `Tabs`（概览/BOM成本/价格体系/关联SU/库存/销售利润/日志），懒加载。
- **TASK-A5** BOM 成本 Tab：`VersionTimeline`(cost_versions) + 当前成本卡 + 节点→`DetailDrawer`(版本快照/作废/对比)。
- **TASK-A6** 关联 SU Tab：`DataTable`(frozenLeft=1,frozenRight=1)，行→SU 速览抽屉→[打开 SU 详情页]。
- **TASK-A7** 接 backend seed + 四态 + 锁定标记。
- **DoD**：见 §9 A 段验收。

---

## 7. 渠道报价管理页实现任务（M5-B）

参 `06-sample-pages-deep-spec.md §2`。
- **TASK-B1** 路由 `features/sales-ops/ChannelQuotePage.tsx`（销售运营中心）。
- **TASK-B2** `PageHeader` 主操作"新增报价"(`quote.create`)；导出受 `export.excel`。
- **TASK-B3** 4× `KpiCard`；`below_floor_count>0`→status=danger。
- **TASK-B4** 视图分段（当前/历史，`view=active|all`）。
- **TASK-B5** `FilterBar`（渠道/达人客户/活动/SU/below_floor/生效时间/状态）。
- **TASK-B6** `DataTable`：列含 money/percent/status；`rowStatus = below_floor?'danger':'active'`；冻结左右。
- **TASK-B7** 行→`DetailDrawer` + `VersionTimeline`；新增报价令同主体旧报价失效；作废→`ConfirmDialog`(非物理删除)。
- **DoD**：见 §9 B 段验收。

---

## 8. 利润与费用看板实现任务（M5-C）

参 `06-sample-pages-deep-spec.md §3`。
- **TASK-C1** 路由 `features/profit/ProfitDashboardPage.tsx`（成本与利润中心）。
- **TASK-C2** `PageHeader` 注入常量 `caliperNote`="渠道贡献利润为经营估算，≠ 财务净利润"(MUST 渲染)；导出受 `export.excel`。
- **TASK-C3** 6× `KpiCard`（退款/负利润用负色与 danger）。
- **TASK-C4** `ProfitWaterfall`：`steps=waterfall`、`mode` 金额/占比切换、`onStepClick` 下钻。
- **TASK-C5** `FilterBar`（时间默认本月；渠道/达人/SU/人员/分类）联动 KPI/瀑布/表。
- **TASK-C6** `DataTable`(compact，多数值列，冻结维度+贡献利润列)；行/段→`DetailDrawer`(mini ProfitWaterfall + expense_ledger)。
- **TASK-C7** 锁定月读 `profit_snapshots` 快照 + `locked` 标记；导出写 `export_logs`。
- **DoD**：见 §9 C 段验收。

---

## 9. 验收 Checklist（M6）

**全局（每页通用）**
- [ ] 无裸 `#hex`/裸 `px`：颜色尺寸全部 token（lint 通过）。
- [ ] 无手写金额/百分比/日期格式化：全部值原子。
- [ ] 无手写 `<table>`：列表全部 `DataTable`。
- [ ] 状态全部 `StatusBadge`（经 `resolveStatus`），无页面级自定义状态色。
- [ ] loading / empty / error / no-permission 四态在每个数据区可达。
- [ ] 权限：敏感字段脱敏 `¥••••` 不隐藏列、不塌布局；写操作经 `<Can>`。
- [ ] 月结锁定：锁月只读 + 锁标记，无直接编辑入口。
- [ ] 跳转保留上下文，未使用 `scrollIntoView`。

**A. Product 详情页**
- [ ] 不滚动见 5 KPI + 生命周期状态。
- [ ] 成本/价格当前版本高亮置顶，历史版本不可编辑（只增不改）。
- [ ] 点任一成本数字可打开命中版本详情。
- [ ] 关联 SU 表冻结首列+操作列，状态用 Badge，可下钻 SU。
- [ ] 无物理删除（仅停用/归档）。

**B. 渠道报价管理页**
- [ ] 默认只显当前有效报价，可切历史。
- [ ] 低于底价行：红状态条 + danger Badge + ↓ vs底价。
- [ ] 新增报价后同主体旧报价自动失效，VersionTimeline 体现覆盖。
- [ ] 作废为状态变更，历史不重算。
- [ ] 唯一键 `(渠道,达人/客户,活动,SU)` 约束生效。

**C. 利润与费用看板**
- [ ] 口径标签"≠ 财务净利润"常驻 PageHeader。
- [ ] ProfitWaterfall 12 段顺序正确：扣减红、小计深蓝灰、每段标绝对值+占比。
- [ ] KPI/瀑布/明细表三者数值一致且随筛选联动。
- [ ] 段/行可下钻维度子瀑布 + 费用明细。
- [ ] 锁月读快照 + locked；导出写 export_logs 且受权限。

---

## 10. 禁止事项（硬红线，违反即打回）

| # | 禁止 | 落地守卫 |
|---|---|---|
| 1 | **硬编码颜色** | lint 禁 `features/**`、组件内裸 `#hex`/裸 rgb；只允 `var(--…)`/`tokens.*` |
| 2 | **页面内随意写独立样式** | 禁页面级 `style={{color/background/border…}}` 写视觉值；样式归组件 + token |
| 3 | **绕过统一 DataTable** | lint 禁 `features/**` 出现 `<table` / 自造表格；列表必用 `DataTable` |
| 4 | **每页单独实现 StatusBadge** | 状态只走 `@ds/primitives/StatusBadge` + `resolveStatus`；禁页面内自绘状态色块 |
| 5 | **先全站重构** | 本 brief 只产出 Design System + 3 样板页 + 一条纵切片；不动其余业务页 |
| 6 | **省略四态** | 每个数据区必须接 loading/empty/error/no-permission；CI 检查 story 覆盖 |
| 7 | 手写格式化 | 金额/百分比/日期/数量必用值原子；lint 禁 `toLocaleString(` 于页面/业务组件 |
| 8 | 物理删除 | 无 delete 接口/按钮；只作废/停用/归档/反结账 |
| 9 | 散落权限 if | 权限走 `<Can>`/`usePermission`；锁定走 `useMonthCloseLock` |
| 10 | 装饰性视觉 | 禁渐变背景/玻璃拟态/emoji/大插画/>radius.lg 圆角/>shadow.lg 阴影 |

---

## 11. 交付与里程碑

| 里程碑 | 产出 | 验收 |
|---|---|---|
| M1 | tokens 三文件 + status-map | §2 DoD |
| M2 | 值原子+复合+layout+四态 | 各组件四态 story |
| M3 | ProfitWaterfall + ImportWizard(+其余) | §4 DoD |
| M4 | types + api-client + seed | 3 页可联动 |
| M5 | 3 样板页 | §9 A/B/C |
| M6 | 联动 + 全局验收 | §9 全局 + §10 零违规 |

**第一轮交付定义**：M1–M5 完成，3 个样板页用 backend seed 真实可交互、可跨页跳转、四态/权限/锁定全部生效、§10 零违规。
