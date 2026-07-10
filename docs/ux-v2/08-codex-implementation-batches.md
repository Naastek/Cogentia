---
title: "08｜Codex Implementation Batches v2"
version: "v2-draft"
date: "2026-06-19"
note: "建议的实现批次。每批含 文件范围/前置条件/不允许修改范围/验收标准/截图验收清单/回归测试范围。本轮只规划，不写代码。"
version: "v2.1"
status: "已确认 / Frozen"
---

# 08｜Codex Implementation Batches v2

> **v2.2 校正：** Batch 1A 中“11 中心”的数量要求已由 `01-revised-information-architecture.md` v2.2 取代，当前固定为 8 个顶级中心。页面还必须经过独立的 `released / preview / reserved` 发布状态门禁；有路由或有权限不等于已经正式发布，主导航不得指向通用占位页。

> 落地顺序遵循"先骨架后纵切片"：先让 8 中心、发布状态门禁、导航与路由成立，再逐域纵切。
> 每批以 `docs/ux-v2/01..06` 为设计输入，以 `docs/design/*`（tokens/组件契约/页面契约）为实现契约。**禁改 `docs/design/*` 与 Design Tokens 数值。**

## 批次依赖图
```
Batch 1A (IA/导航/路由) ──► Batch 1B (通用交互基础设施)
Batch 1A+1B ──► Batch 2 (工作台/销售导入/月结)
            ├─► Batch 3 (Product/Sales Unit)
            ├─► Batch 4 (报价/利润/提成)
            └─► Batch 5 (库存/权限/数据开放)
Batch 2..5 ──────────────► Batch 6 (视觉精修与一致性回归)
```

---

## Batch 1A · 全局 IA、导航、路由

**目标**：把 8 中心+经营管理中心改为 11 中心；路由表、侧边栏（含 D1 角色级中心）、Topbar、路由守卫成立。

- **文件范围**：
  - `frontend/src/app/routes.ts`（重写路由表 + 动态详情匹配 + 客户端重定向）
  - `frontend/src/design-system/layout/Sidebar/reservedCenters.ts`（11 中心模型 + 中心级权限）
  - `frontend/src/design-system/layout/Sidebar/Component.tsx`（移除 operations；中心按角色过滤 D1）
  - `frontend/src/design-system/layout/Topbar`、`AppShell/Component.tsx`（月结状态条常驻）
  - `frontend/src/App.tsx`（路由 switch + NotFound/NoPermission，去 Dashboard 回退）
  - `frontend/src/i18n/zhCN.ts`（中心/页面标签；术语 Product→产品、Sales Unit→销售单元）
- **前置条件**：`01` IA 与路由映射、`05` 路由模型、`09` 决策（D1/D6/C1）已冻结。
- **不允许修改**：业务页面内部逻辑（仅改其路由挂载）；Design Tokens；`docs/design/*`；各对象数据 backend seed。
- **验收标准**：
  1. 侧栏恰好 11 顶级中心，无 `经营管理`；利润/月结/业绩/API 在业务中心下。
  2. 客户与业务来源中心按角色显形（D1）；`channel`/`platform-admin`/重复 `users-roles` 解散归位。
  3. 未知路由 → NotFoundState；无权限 → NoPermissionState（不回退 Dashboard）。
  4. Topbar 月结状态卡常驻；旧路由（`/dashboard`/`/channel-quotes` 等）**客户端 replace 重定向**（非 301）到新路径。
- **截图验收清单**：新侧栏（对照 screenshot 01 左栏）；NotFound 页；NoPermission 页；Topbar 月结条。
- **回归测试范围**：`app-routing.test.tsx`；各 route → component 映射；权限过滤侧栏；旧链接重定向。

---

## Batch 1B · 通用交互基础设施（不得推迟到 Batch 6）

**目标**：建立全站复用的交互基础，供 Batch 2–5 直接使用。

- **文件范围**：
  - `design-system/components/Tabs`（URL `?tab=` 同步）
  - `design-system/components/DataTable`（列显隐/密度/冻结列/分页）
  - `design-system/components/FilterBar`（主筛选/高级筛选/Chips）+ SavedViews 模型
  - `design-system/components/ConfirmDialog`（高风险模板，简体中文键入确认）
  - 抽屉深链容器（描述性 ID + 浏览器后退）；列表状态恢复（筛选/排序/页码/滚动）
  - Export Job / Export Log 基础模式
- **前置条件**：Batch 1A；`04` 筛选与视图、`05` 下钻与 URL 状态已冻结。
- **不允许修改**：Design Tokens 数值；IA/路由结构（Batch 1A 成果）；`docs/design/*`。
- **验收标准**：
  1. Tabs URL `?tab=` 同步，禁逐页手写 replaceState。
  2. 抽屉深链（描述性 ID）+ 后退关闭；列表返回还原筛选/排序/页码/滚动。
  3. FilterBar 主/高级筛选 + Chips；Saved Views 可创建/选择/预设（按 `04` §5）。
  4. DataTable 列显隐/密度/冻结列/分页可用且持久化。
  5. ConfirmDialog 高风险模板（简体中文键入，如 `锁定 2026-05`）；Export Job→Export Log 可走通。
- **截图验收清单**：FilterBar 主/高级+Chips；Saved Views 下拉；DataTable 列设置/密度 Popover；ConfirmDialog 键入态；抽屉深链后退。
- **回归测试范围**：URL 状态序列化/还原；Saved View 套用；列设置持久化；ConfirmDialog 键入校验；Export Log 写入。

---

## Batch 2 · 工作台、销售导入、月结（第一纵切片）

**目标**：三个 P0 核心工作流成立——经营工作台、5 步导入向导、月结全屏校正+强确认锁账。

- **文件范围**：
  - `frontend/src/features/core/CorePages.tsx` 中 Dashboard / SalesImport / MonthClose 抽出为独立 feature 文件
  - `frontend/src/business-components/ImportWizard/*`（实现 5 步）
  - 新增 `features/workbench/*`、`features/month-close/*`、`features/sales-ops/import/*`
  - `ChangeDiffPanel`、`ConfirmDialog`（接锁账键入确认）
- **前置条件**：Batch 1 完成；`06`①④⑤、`03` 高风险清单、D4/D5 已确认。
- **不允许修改**：路由结构（用 Batch 1 成果）；tokens；其他中心页面；`docs/design/*`。
- **验收标准**：
  1. 工作台 = KPI+月结卡+预警摘要+待办+趋势；无全量经营表（对照 G2）。
  2. 导入 5 步可走通：上传→映射(未完成阻断)→校验分类→异常(未匹配进编码异常池)→确认入账(ConfirmDialog+影响行数+日志)；重复订单阻断。
  3. 月结：批次列表 + 全屏环节工作台(ChangeDiffPanel)；锁账 ConfirmDialog danger+键入`LOCK`+日志；锁后只读联动 + 反结账高权限。
  4. 批次/映射/原始文件/异常行留存（IMPORT-007）。
- **截图验收清单**：工作台（替代 screenshot 01）；导入向导 5 步（替代 18/19）；月结列表+工作台+锁账确认（替代 22/23）。
- **回归测试范围**：导入校验/重复检测/异常入池；月结状态流 `lib/month-close`；锁后写禁用；ConfirmDialog 键入校验。

---

## Batch 3 · Product、Sales Unit

**目标**：商品中心与 SKU 中心对象详情标准化；非物理删除；旧展示区清除。

- **文件范围**：
  - `frontend/src/features/product/ProductDetailPage.tsx`（拆分 list/detail；删旧展示区；Tabs syncUrl）
  - 新增 `features/sales-units/*`（list + `/:id` detail + 外部编码/发布/异常池）
  - `VersionTimeline`、`DetailDrawer`、`Tabs`（syncUrl）
  - 作废/停用/归档 handler（替换 filter rows）
- **前置条件**：Batch 1；`01`、`02`、`06`②、`05` 下钻模型确认（D2/D3）。
- **不允许修改**：tokens；月结/导入/工作台（Batch 2）；`docs/design/*`。
- **验收标准**：
  1. Product 详情 7 Tab，URL 同步、懒加载；删除「权限展示区」旧展示区与占位说明卡。
  2. 成本/价格用 VersionTimeline；确认生效 ConfirmDialog+日志；版本只增不改。
  3. Sales Unit 有独立 `/sales-units/:id` 详情（组件/编码/发布/销售/利润 Tab）。
  4. 产品/SKU 删除 → 作废/停用/归档 + ConfirmDialog + 日志（无物理删除）。
  5. 角色无权限 → NoPermissionState，Tab 骨架不消失（纠正 role-hide）。
- **截图验收清单**：Product 详情（替代 05-09，无旧展示区）；SU 列表/详情（替代 10-11）；作废确认弹窗。
- **回归测试范围**：版本生效区间不重叠校验；非物理删除；Tab URL 同步；`admin-interaction-redesign.test.tsx` 相关。

---

## Batch 4 · 渠道报价、利润、业绩提成

**目标**：报价生命周期真实；利润看板转正；业绩/提成编辑器落地。

- **文件范围**：
  - `frontend/src/features/sales-ops/ChannelQuotePage.tsx`（删费用规则/示例/预埋入口；create/edit/void/export 真实）
  - 新增 `features/sales-ops/commission-rules/*`（达人规则）
  - `frontend/src/features/profit/ProfitDashboardPage.tsx`（去测试命名；移内联费用录入→`/profit/expenses`；详情抽屉补 mini 瀑布+费用账本）
  - 新增 `features/performance/*`（业绩看板/归属/规则/结算）
  - `AttributionEditor`、`CommissionRuleEditor`、`ProfitWaterfall`
- **前置条件**：Batch 1；Batch 3（报价依赖底价来源 Product 价格、SU）；`06`③⑥、`03`、C3/C4 确认。
- **不允许修改**：tokens；Batch 2/3 成果；`docs/design/*`。
- **验收标准**：
  1. 报价：新增(旧版自动失效)/编辑(新版本)/作废(ConfirmDialog+日志)/导出(export_logs) 均真实；低于底价行级 danger；无预埋显形；主筛选4+更多。
  2. 利润看板在成本利润中心，口径标签常驻；详情抽屉 mini 瀑布+费用账本；费用录入独立。
  3. 业绩归属用 AttributionEditor（合计 100% 校验，锁后走调整）；提成规则版本化 CommissionRuleEditor；结算快照化。
- **截图验收清单**：报价页+详情抽屉（替代 12-15）；利润看板+下钻抽屉（替代 16-17）；业绩/提成页（替代 24）。
- **回归测试范围**：报价唯一键与版本失效；belowFloor 校验；归属合计校验；提成版本/快照；锁后调整记录。

---

## Batch 5 · 库存、权限、数据开放

**目标**：库存履约子页补全；系统管理权限闭环；API/导出生命周期。

- **文件范围**：
  - 新增 `features/inventory/*`（总览 + 入库/出库/发货包裹/快递成本/仓库）
  - `frontend/src/features/core/CorePages.tsx` 中 Users/Permission/ApiKeys 抽出 → `features/system/*`、`features/integration/*`
  - `PermissionMatrix`（diff+确认+日志）；API Key 创建/一次性明文/禁用/调用日志/导出记录
  - 解散 `platform-brands`：店铺映射→SKU 外部编码；连接器→集成中心
- **前置条件**：Batch 1；Batch 2（导入/月结产生库存与导出场景）；`01`、`02`、`03` 确认（C5/D6）。
- **不允许修改**：tokens；Batch 2-4 成果；`docs/design/*`。
- **验收标准**：
  1. 库存：当前/分仓/预警 Tab + 入库/出库/发货包裹(一单多仓多包裹)/快递成本/仓库子页；流水非物理删除。
  2. 权限矩阵：变更 diff + 敏感权限二次确认 + 日志；用户停用联动 API Key 失效。
  3. API Key：创建(绑定用户+Scope，一次性明文)/禁用(ConfirmDialog)/调用日志/导出记录；高层查看者默认不可建 Key。
  4. platform-admin 中心已解散归位。
- **截图验收清单**：库存子页（替代 20-21）；权限矩阵保存确认（替代 26）；API Key 创建一次性明文（替代 27）。
- **回归测试范围**：`lib/permission`；权限矩阵保存 diff；Key 权限≤用户权限、禁用联动；库存流水不可删；导出写 export_logs。

---

## Batch 6 · 视觉精修与一致性回归

**目标**：全站交互/视觉一致性收口，对齐 Design Contract 验收。

- **文件范围**：跨页一致性（PageHeader/KPI/StatusBadge/值原子/Saved Views/列设置/四态/loading 骨架/空错态）；`design-system/styles.css` 组件级归属；移除残留示例标签。
- **前置条件**：Batch 1-5 完成。
- **不允许修改**：tokens 数值；已确认的 IA/路由结构；`docs/design/*`。
- **验收标准**：
  1. 6 页跨页一致性校验（`06` 末表）全通过：信息层级、主操作数、版本史、差异、瀑布、高风险确认、下钻、权限、锁定。
  2. 值原子（Money/Percent/Date/Quantity/Status）为唯一格式化出口；0 与 `—` 区分。
  3. 四态全可达；Saved Views/列设置/密度/冻结列落地；无 < 12px 字号换密度。
  4. 无示例/旧验证区残留；无 未接真实流程 假入口。
- **截图验收清单**：6 关键页面终版逐张；四态各一张；脱敏态一张；锁定态一张。
- **回归测试范围**：全量 `__tests__`；视觉回归（如有快照）；权限角色矩阵复测；Contract §16 验收对照。

---

## 跨批次全局禁改清单（MUST NOT，所有批次）
- ❌ 修改 `docs/design/*`（Design Baseline v1）。
- ❌ 改动 Design Tokens 数值或新增视觉常量（只引用 token）。
- ❌ 物理删除任何业务对象（一律作废/停用/归档/反结账）。
- ❌ 把多步流程塞抽屉/弹窗；把高风险操作做成无确认/无日志。
- ❌ 使用 `scrollIntoView` 或破坏历史栈的跳转。
- ❌ 让预埋功能（报价单/OA/Webhook/客户联系人 P1）在 P0 显形。
- ❌ 在业务页保留示例/权限展示区/旧验证区块。

## 验收角色矩阵（每批通用复测）
| 角色 | 复测重点 |
|---|---|
| 系统管理员 | 全功能 + 权限/API/备份 |
| 产品经理 | Product/成本/价格可写，其余只读 |
| 电商经理/供应链 | SKU/编码/发布/库存可写 |
| 销售助理 | 导入/校正/退款/结算准备 |
| 零售总监 | 锁账/反结账/敏感审批 |
| 高层查看者 | 全只读 + Excel 导出，无写/无建 Key；敏感字段脱敏 |
