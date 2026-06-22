---
title: "Codex Handoff Guide｜零售部门业务运营系统 Retail Business OS"
version: "1.0"
audience: "Codex / 前端工程师"
note: "落地指南。先建 Design System，再做样板页；据 tokens + 组件契约 + 页面契约实现，禁止照图复刻。"
---

# Codex Handoff Guide｜Retail Business OS

> **三条铁律（MUST）**：
> 1. **不要照图复刻**。没有最终设计图，你的输入是 `02-design-tokens.md` + `03-component-spec.md` + `04-page-specs.md`，据此实现。
> 2. **先 Design System，再样板页**。先把 tokens 与组件库做对、做全四态，再拼页面。
> 3. **先用 Backend Seed Data 做真实交互**，不等后端；按 API Contract（PRD §8）定义 client 接口，backend seed 实现可替换。

---

## 1. 推荐前端目录结构

```text
src/
├── app/                      # 应用入口、路由、AppShell 挂载
│   ├── router.tsx            # 11 中心 + 页面路由（懒加载）
│   └── providers.tsx         # 权限/月结/主题 Context
│
├── design-system/            # ① 先做这一层
│   ├── tokens/
│   │   ├── tokens.json        # 唯一事实来源（从 02-design-tokens.md 生成）
│   │   ├── tokens.css         # CSS 变量产物
│   │   └── tokens.ts          # TS 常量产物（类型安全引用）
│   ├── primitives/            # 值原子：MoneyText/PercentText/DateText/QuantityText/StatusBadge
│   ├── components/            # 复合组件：DataTable/FilterBar/KpiCard/DetailDrawer/ConfirmDialog/Tabs/VersionTimeline/ChangeDiffPanel/AuditLogTimeline/EmptyState/LoadingSkeleton/ErrorState/NoPermissionState
│   ├── layout/                # AppShell/Sidebar/Topbar/PageHeader
│   └── index.ts               # 统一导出
│
├── business-components/       # ② 业务组件（依赖 design-system）
│   ├── ProfitWaterfall/
│   ├── ImportWizard/
│   ├── AttributionEditor/
│   ├── CommissionRuleEditor/
│   └── PermissionMatrix/
│
├── features/                  # ③ 按 11 中心组织页面
│   ├── dashboard/
│   ├── product/               # Product 详情 / BOM 成本 / 价格体系
│   ├── sales-unit/
│   ├── sales-ops/             # 报价 / 达人规则 / 销售导入
│   ├── inventory/
│   ├── profit/                # 利润看板 / 费用账本
│   ├── performance/           # 业绩与提成
│   ├── month-close/
│   ├── data-api/              # API Key / Scope / 日志
│   └── system/                # 用户角色权限
│
├── lib/
│   ├── permission/            # <Can>、usePermission、脱敏工具
│   ├── month-close/           # 锁定态工具
│   ├── format/                # 仅供值原子内部使用，不对外暴露裸格式化
│   └── api-client/            # 按 PRD §8 API Contract 的 client（backend seed/Real 可换）
│
├── backend seed/                      # ④ backend seed 数据与 handlers
│   ├── data/                  # 各对象 backend seed records
│   ├── handlers/              # API handlers，对齐 api-client
│   └── seed.ts                # 关系一致的种子数据（一条纵切片打通）
│
└── types/                     # 业务对象类型（对齐 PRD §6 数据模型）
```

---

## 2. Design Tokens 文件建议

- **唯一来源**：`tokens.json`（手工从 `02-design-tokens.md` 落地）。**禁止**散落硬编码。
- **三产物**：
  - `tokens.css` — `:root { --color-brand-primary: #2F5BEA; ... }`，组件用 `var(--...)`。
  - `tokens.ts` — 带类型的常量对象，供 JS 逻辑/图表配色引用。
  - 可选 Tailwind/UnoCSS preset 由 tokens.json 生成，禁止再写裸值类名。
- **状态色映射**：把 `businessStatusMap` 实现为 `lib/status.ts` 单一函数 `resolveStatus(business): StatusSemantic`，StatusBadge 内部调用。
- **校验**：加 lint 规则/脚本禁止组件内出现裸 `#hex`、裸 `px`（图表数据值除外）。

---

## 3. Component 目录建议（design-system/）

- 每个组件一个目录：`Component.tsx` + `Component.types.ts` + `Component.stories.tsx`（或 demo）+ `index.ts`。
- **四态强制**：每个数据组件必须实现 loading/empty/error/no-permission 故事，CI 检查覆盖。
- **props 只接受 token 引用或语义枚举**，不接受裸颜色/尺寸。
- 值原子是**格式化唯一出口**，复合组件内部也调用它们（禁止内部再手写 `toLocaleString`）。
- 顺序：先值原子 → 再 DataTable/FilterBar/KpiCard → 再浮层/版本组件 → 最后 layout。

---

## 4. Business Components 目录建议

- 依赖 design-system，不反向依赖 features。
- 5 个业务组件按 `03-component-spec.md` §F 实现；尤其 **ProfitWaterfall** 与 **ImportWizard** 优先，因为样板页依赖。
- 业务组件内部所有金额/状态/版本仍走值原子与 StatusBadge/VersionTimeline。
- 锁定态/权限态由 props 注入（`locked`、`permission`），组件自动降级，不在页面里散判断。

---

## 5. Backend Seed Data 目录建议

- 用 API（或等价）拦截 `api-client` 请求，handlers 对齐 PRD §8 接口与 §6 数据模型。
- `seed.ts` 必须构造**关系一致**的一条纵切片数据（见 §9），让样板页能真实联动（点报价能看到对应 Product 底价、点利润能下钻到 SU）。
- backend seed records 覆盖四态场景：正常 / 空 / 错误（特定 id 触发 500）/ 无权限（特定角色）。
- backend seed 与真实 client 同接口签名，后端就绪后**只换实现不改页面**。

---

## 6. Page Specs 如何转成页面

每个 `04-page-specs.md` 页面按固定装配顺序实现：

```text
1. 路由 + 懒加载注册到对应中心
2. PageHeader（标题/面包屑/状态/主操作/Tabs）
3. KPI 区（KpiCard 组，结论先行）
4. FilterBar（若有）
5. 主内容区（DataTable / 看板 / 向导 / 详情 Tabs）
6. DetailDrawer / ConfirmDialog 挂载
7. 接四态：loading/empty/error/no-permission
8. 接权限：<Can> 包裹操作，sensitive 字段脱敏
9. 接月结锁定：locked → 只读 + 锁标记
10. 接 backend seed client + seed 数据，验证真实交互与跳转
```

- 页面只**组合**组件，不在页面写表格/格式化/状态色逻辑。
- 跳转用路由 + 保留上下文，**禁止 `scrollIntoView`**。

---

## 7. 不允许硬编码的内容（MUST NOT）

1. ✗ 颜色/间距/字号/圆角/阴影/层级裸值 —— 一律 token。
2. ✗ 金额/百分比/日期/数量格式化 —— 一律值原子。
3. ✗ 状态文案→颜色映射散写 —— 用 `businessStatusMap`。
4. ✗ 权限判断散落 if —— 用 `<Can>` / `usePermission`。
5. ✗ 月结锁定判断散写 —— 用统一 `useMonthCloseLock`。
6. ✗ 接口 URL/字段名散写 —— 集中在 api-client + types。
7. ✗ 物理删除接口/按钮 —— 只作废/停用/归档/反结账。

---

## 8. 哪些地方必须使用统一组件（MUST）

| 场景 | 必用组件 |
|---|---|
| 任何数据列表 | DataTable（禁手写 table） |
| 任何金额/百分比/日期/数量 | MoneyText/PercentText/DateText/QuantityText |
| 任何业务状态 | StatusBadge |
| 任何版本历史 | VersionTimeline |
| 任何差异对比 | ChangeDiffPanel |
| 利润链路 | ProfitWaterfall |
| 多步导入 | ImportWizard |
| 业绩归属 | AttributionEditor |
| 提成/佣金规则 | CommissionRuleEditor |
| 权限配置 | PermissionMatrix |
| 列表筛选 | FilterBar |
| 详情速览 | DetailDrawer |
| 关键确认 | ConfirmDialog |
| 四态占位 | EmptyState/LoadingSkeleton/ErrorState/NoPermissionState |

---

## 9. 哪些页面优先做样板（第一阶段 3 页）

按 PRD §10.5，先用 3 页确定整体风格与组件验证，**不要先做全站**：

| 顺序 | 样板页 | 验证的核心组件 |
|---|---|---|
| 样板一 | **Product 详情页** | PageHeader · KpiCard · VersionTimeline · DataTable · StatusBadge · DetailDrawer · Tabs |
| 样板二 | **渠道报价管理页** | FilterBar · DataTable · StatusBadge · MoneyText · VersionTimeline · DetailDrawer |
| 样板三 | **利润与费用看板** | KpiCard · ProfitWaterfall · FilterBar · DataTable · 口径标签 |

三页打通即覆盖：版本时间线、表格体验、值原子、利润瀑布、抽屉、筛选、四态、权限脱敏、月结锁定——足以锁定全站风格。

---

## 10. 第一阶段实现的纵切片（业务闭环）

按 PRD §11.3，第一条开发闭环用一套 seed 数据打通：

```text
Product → BOM 成本版本 → Product 价格体系 → Sales Unit
→ 渠道报价 → 销售导入 → 成本快照 → 费用扣减
→ 渠道贡献利润 → 月结校正 → 报表展示
```

seed 数据必须让这条链在 3 个样板页 + 月结页之间真实联动。

---

## 11. 给 Codex 的第一轮任务清单

> 按顺序执行，每步可独立验收。

**阶段 A — Design System 地基**
- [ ] A1. 从 `02-design-tokens.md` 生成 `tokens.json` + `tokens.css` + `tokens.ts`（含 status / value / chart / table.density）。
- [ ] A2. 实现 `lib/status.ts`（businessStatusMap）、`lib/permission`（<Can>/usePermission/脱敏）、`lib/month-close`（useMonthCloseLock）。
- [ ] A3. 实现值原子：MoneyText / PercentText / DateText / QuantityText / StatusBadge（含脱敏、空值 `—`、等宽右对齐），附四态/边界 stories。
- [ ] A4. 实现 DataTable（排序/筛选钩子/列显隐持久化/密度/冻结列/行选择/虚拟滚动/四态）与 FilterBar。
- [ ] A5. 实现 KpiCard / DetailDrawer / ConfirmDialog / Tabs / VersionTimeline / ChangeDiffPanel / AuditLogTimeline。
- [ ] A6. 实现四态占位组件 + LoadingSkeleton 各 variant。
- [ ] A7. 实现 layout：AppShell / Sidebar（11 中心，权限过滤）/ Topbar（月结状态条 + 预警）/ PageHeader。

**阶段 B — 业务组件**
- [ ] B1. ProfitWaterfall（含口径标签、扣减红、下钻）。
- [ ] B2. ImportWizard（5 步、异常进池、确认入账）。
- [ ] B3. AttributionEditor / CommissionRuleEditor / PermissionMatrix。

**阶段 C — backend seed 与纵切片数据**
- [ ] C1. 定义 `types/`（对齐 PRD §6）与 `api-client`（对齐 PRD §8）。
- [ ] C2. API handlers + `seed.ts`（§10 纵切片关系一致，覆盖四态/权限展示区）。

**阶段 D — 3 个样板页**
- [ ] D1. Product 详情页（样板一）。
- [ ] D2. 渠道报价管理页（样板二）。
- [ ] D3. 利润与费用看板（样板三）。
- [ ] D4. 三页跨页跳转 + 权限脱敏 + 月结锁定联动验收。

**验收门槛（每阶段）**：无裸值/无手写格式化（lint 通过）；四态可达；权限与锁定生效；样板页用 backend seed 真实交互。

---

## 12. 红线提醒（再次强调）

1. 不要照图复刻——按 tokens + 组件契约 + 页面契约实现。
2. 先 Design System 再样板页；先值原子再复合再业务再页面。
3. 先 backend seed 真实交互，不等后端；client 接口对齐 API Contract，可无缝替换。
4. 不要一开始重构全站——只做 3 个样板页 + 一条纵切片。
5. 所有"删除"都是作废/停用/归档/反结账；所有金额可追溯版本/快照。
