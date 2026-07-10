---
title: "07｜Current-to-Target Delta v2"
version: "v2-draft"
date: "2026-06-19"
note: "按当前截图与源码，逐项说明 保留/移动/拆开/删除/补充，引用截图文件名与审计问题，按 P0/P1/P2 排序。"
version: "v2.1"
status: "已确认 / Frozen"
---

# 07｜Current-to-Target Delta v2

> **v2.2 校正：** 本文件中的“11 中心”与 G1 验收数量已由 `01-revised-information-architecture.md` v2.2 取代。当前固定为 8 个顶级中心；成本与利润、业绩与提成归入工作台，客户与业务来源归入销售运营。其余页面级 Delta 仍可用于历史问题追溯，但不能据此把 `preview/reserved` 页面放回生产主导航。

> 动作词：**保留 Keep** · **移动 Move** · **拆开 Split** · **删除 Remove** · **补充 Add**。
> 引用：`screenshot 01..27`（见 `screenshot-index.md`）；审计文件 `00..04`；源码 `frontend/src/...`。

---

## P0（阻塞内部 UAT）

### G1 · 导航：8 中心+经营管理中心 → 11 中心
- **动作**：Move + Add
- **现状**：`reservedCenters.ts:4-45` = dashboard/product/channel/sales/inventory/platform-admin/account-admin/`operations`；P0 模块在 `经营管理`（screenshot 01/16/22/24 左下侧栏可见）。
- **审计**：`00` Top15 #1#2；`01` 全表；`04` Navigation centers P0。
- **目标**：11 中心固定（见 `01`）。利润/月结/业绩/API 出经营管理中心；channel/platform-admin 解散。
- **验收**：侧栏恰好 11 顶级中心，无 `经营管理`；P0 页均在业务中心下。

### G2 · 工作台：经营数据表页 → 经营工作台
- **动作**：Remove + Add
- **现状**（screenshot 01）：首屏「经营数据表」+「最近导入销售记录」两张表（`CorePages.tsx:418-473`）。
- **审计**：`00` Top15 #3；`04` Dashboard P0。
- **删除**：两张全量表。**补充**：KPI×6 + 月结状态卡 + 预警摘要 + 我的待办 + 趋势图（见 `06`①）。
- **验收**：不滚动看懂经营状态 + 我的待办；KPI 可钻取。

### G3 · 非物理删除
- **动作**：Remove（删除语义）+ Add（作废/停用/归档）
- **现状**：产品/SKU/用户/店铺/品牌删除均 filter rows（`ProductDetailPage.tsx:860-873`、`CorePages.tsx:670/1885/2402`）。
- **审计**：`00` Top15 #4；`02` Archive/Delete 表；`04` 设计原则 P0。
- **目标**：删除入口→作废/停用/归档 + ConfirmDialog（原因+影响+日志）。
- **验收**：全站无物理删除；状态变更留痕。

### G4 · 月结：内联面板 → 全屏校正工作台 + 强确认锁账
- **动作**：Move + Split + Add
- **现状**（screenshot 22/23）：内联月份输入+创建批次+锁定按钮+几张校正表（`CorePages.tsx:1659-1710`），锁账无确认。
- **审计**：`00` Top15 #5；`02` 锁账缺 ConfirmDialog；`04` Month close P0。
- **目标**：列表 + 全屏环节工作台（ChangeDiffPanel），锁账 ConfirmDialog danger+键入`LOCK`+日志，反结账高权限（见 `06`⑤）。
- **验收**：环节校正可用；锁账强确认+日志；锁后只读联动。

### G5 · 销售导入：堆叠单页 → 5 步向导 + 批次列表
- **动作**：Split + Add + Move
- **现状**（screenshot 18/19）：单页「上传+销售状态看板+SKU匹配+校验+批次+映射+异常」（`CorePages.tsx:857-1393`）；`ImportWizard` 为 21 行占位（`business-components/ImportWizard:1-21`）；标题误为「销售报表」。
- **审计**：`00` Top15 #6；`03` 七区筛选 P0；`04` Sales import P0。
- **拆开**：上传/映射/校验/异常/入账→5 步向导；销售状态看板→`/sales/order-items`；批次→`/sales/import-batches`；映射模板→集成中心。**补充**：真实 ImportWizard 组件。
- **验收**：5 步可走通；未匹配进异常池；重复订单阻断；批次/映射/原始文件留存。

### G6 · 渠道报价：未接真实流程 + 混杂 → 真实生命周期 + 纯净报价页
- **动作**：Remove + Move + Add
- **现状**（screenshot 12-15）：header「新增/导出」未接真实流程，create 为内联面板（`ChannelQuotePage.tsx:107/1036`）；edit/void 未接真实流程 无确认（`:889-890`）；页内含费用规则(`:645-715`)、权限展示区(`:719-785`)、可见「报价单/OA 暂不接入」「占位数据」标签与预埋 quote-order 入口(`:888-891`)。
- **审计**：`00` Top15 #7#8#15；`02` quote 表；`04` Channel quote P0、P0 reserved。
- **删除**：费用规则区、权限展示区、预埋入口与示例标签。**移动**：达人费用规则→`/sales/commission-rules`；报价页→销售运营中心。**补充**：新增(抽屉,旧版自动失效)/编辑(新版本)/作废(ConfirmDialog+日志)/导出(export_logs)。
- **验收**：create/edit/void/export 均真实；无预埋显形；筛选主4+更多。

### G7 · 利润看板：试验定位 + 混写 → 核心分析页
- **动作**：Move + Remove + Add
- **现状**（screenshot 16/17）：命名「利润看板」在经营管理中心（`ProfitDashboardPage.tsx:508-513`）；含权限展示区(`:588`)与内联费用录入面板(`:81-149`)；详情抽屉缺 mini 瀑布/费用账本(`:352-410`)。
- **审计**：`00` Top15 #9#10；`04` Profit P0。
- **移动**：→ 成本与利润中心 `/profit`，去"测试"命名。**删除**：权限示例、内联费用录入(归 `/profit/expenses`)。**补充**：详情抽屉 mini 瀑布+费用账本；口径标签常驻。
- **验收**：作为 P0 核心看板；瀑布+下钻完整；费用录入独立。

### G8 · 必备业务组件占位 → 真实实现
- **动作**：Add
- **现状**：`ImportWizard`/`AttributionEditor`/`CommissionRuleEditor`/`PermissionMatrix` 均占位（`business-components/*`）。
- **审计**：`00` Top15 #13；`04` 各组件 P0。
- **目标**：按 Component Spec §F 实现并接入对应工作流（导入/业绩归属/提成规则/权限矩阵）。
- **验收**：四个组件在目标页真实可用，满足版本/快照/校验/日志契约。

### G9 · 高风险操作普遍缺确认 → 统一 ConfirmDialog + 日志
- **动作**：Add
- **现状**：锁账、作废报价、保存权限、确认入账、生成提成快照、切换用户/店铺/品牌状态均无确认（`02` Confirm 表）。
- **目标**：全部按 `03` §2 高风险清单补 ConfirmDialog + 日志（敏感加键入确认）。
- **验收**：高风险操作均有影响说明、确认与审计留痕。

### G10 · 商品中心能力缺失 → 商品中心主页 + SU 详情能力
- **动作**：Move + Add
- **现状**（screenshot 10/11）：SKU 列表挂在 product 中心（`CorePages.tsx:475-856`），仅抽屉无详情路由；删除为物理删除。
- **审计**：`01` 商品中心缺少独立归属；`04` Sales Unit/SKU P0。
- **目标**：商品中心作为 `/sales-units` 主页入口；新增 `/sales-units/:id` 详情能力，外部编码、包装条码、渠道发布和异常处理放入主页 Tab、详情 Tab、批量操作、抽屉和弹窗。
- **验收**：SU 有统一对象详情能力；编码/发布/异常处理可达但不拆成侧边栏独立入口。

### G11 · API/导出与系统管理 → 完整生命周期 + 拆分归位
- **动作**：Move + Add + Split
- **现状**（screenshot 25-27）：API Key 只读占位在经营管理中心（`CorePages.tsx:2863-2871`）；用户删除物理；权限保存无 diff/确认（`:2194/2285`）；users-roles 重复占位；account/platform/system 分散。
- **审计**：`00` Top15 #4#15；`04` API/export、System users P0。
- **目标**：API→`/integration/api-keys`（创建/Scope/一次性明文/禁用/调用日志/导出记录）；用户→`/system/users`（停用联动 Key）；权限→`/system/permissions`（diff+确认+日志）；删除重复 users-roles。
- **验收**：Key 生命周期完整；权限改动可审计；系统管理统一。

---

## P1（影响评估，非阻塞）

| # | 动作 | 项 | 现状/审计 | 目标 |
|---|---|---|---|---|
| P1-1 | Add | Saved Views | 全站缺失，FilterBar 仅显计数（`FilterBar:80`）`03` P1 | 按 `04` §5 落地创建/选择/预设 |
| P1-2 | Add | DataTable 高级能力 | 列显隐/密度/冻结/分页/导出未实现（`DataTable:70-190`）`04` P1 | 按 `04` §4 落地 |
| P1-3 | Add | 全局月结状态条 | 仅传 monthClose 才渲染（`AppShell:27-31`）`04` P1 | Topbar 常驻 |
| P1-4 | Add | 统一对象详情路由 | 仅 Product 有（`routes.ts:40-48`）`03` 钻取 | SU/月结批次等补详情或规范抽屉深链 |
| P1-5 | Split | 超大文件域耦合 | CorePages 2871 行、ProductDetailPage 2392 行 `00` | 按中心/页拆分（落地批次相关，见 `08`） |
| P1-6 | Move | 库存履约子页缺失 | 仅状态/上传/预警（`CorePages.tsx:1395-1657`）`04` Inventory | 补入库/出库/发货包裹/快递成本/仓库；批次成本记录入口下个版本再定 |
| P1-7 | Add | 路由守卫 | 未知路由回退 Dashboard（`App.tsx:316`）`04` P1 | NotFound/NoPermission 整页 |
| P1-8 | Move | BOM/价格审批语义偏轻 | `04` BOM/Price P1 | 确认生效 ConfirmDialog+审批权限+日志 |

---

## P2（打磨 / 后续硬化）

| # | 动作 | 项 | 现状/审计 |
|---|---|---|---|
| P2-1 | Keep+改 | 角色 Tab 隐藏 → 稳定骨架 | 产品经理角色隐藏 Tab（`ProductDetailPage:52-53`）`04` P2 → 改 NoPermissionState |
| P2-2 | Add | Tab URL 统一同步 | 现状手写 replaceState（`:79-89`）`04` P2 → Tabs syncUrl |
| P2-3 | Add | 导出真实任务/日志 | 乐观提示/未接真实流程（`:1664/2298`）`04` P2 → export_logs |
| P2-4 | Keep | design-system 预览路由 | 保留在业务导航外（`routes.ts`）`04` P2 |
| P2-5 | Remove | 示例标签/占位数据 | 报价/利润页示例标签（screenshot 12/16）→ 全部移除 |

---

## 截图 → Delta 对照索引

| 截图 | 对应 Delta |
|---|---|
| 01 dashboard | G2 |
| 02-04 product list/drawer | G3、P2-1 |
| 05 product detail | G3（详情旧展示区删除）、`06`② |
| 10-11 sales unit | G10 |
| 12-15 channel quote | G6 |
| 16-17 profit | G7 |
| 18-19 sales import | G5 |
| 20-21 inventory | P1-6 |
| 22-23 month close | G4 |
| 24 performance | G1、G8 |
| 25-27 users/permission/api | G11、G9 |
