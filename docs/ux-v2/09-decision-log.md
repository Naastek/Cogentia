---
title: "09｜Decision Log v2.1"
version: "v2.1"
date: "2026-06-19"
status: "已确认 / Frozen"
note: "Round 1 评审最终裁决。本文件为 docs/ux-v2/00–08 的权威决策来源；任何冲突以本文件为准。"
---

# 09｜Decision Log v2.1

> 记录 Round 1 评审的 D1–D7 最终决策、C1–C6 冲突裁决、跨文档一致性修正、批次拆分。
> 文档 00–08 已据此更新为 **v2.1 / Frozen**。**不修改 `docs/design/*` 与 Design Tokens。**

---

## A. D1–D7 最终决策

| 编号 | 决策 | 落地 | 影响文档 |
|---|---|---|---|
| **D1** | 接受。客户与业务来源中心 P0 显形，但**按角色显示**：销售、市场经理、销售助理、零售总监可见；无关角色不显示该中心。 | Sidebar 中心级权限按角色过滤 | 01, 02 |
| **D2** | 接受（修订）。BOM 测算成本与产品价格体系**仅以 Product 详情 Tab 作为唯一编辑入口**；Tab 统一 `?tab=cost` / `?tab=price`，**禁用** `/products/:id/cost` 子路径。产品列表新增可选列：当前 BOM 成本、标准价、底价、生效日期、成本/价格完整性；提供 Saved Views「待补成本」「价格即将失效」。 | 详见 B 段 + 04 列与视图 | 01, 04, 05, 06 |
| **D3** | 接受。渠道报价详情用**可深链右侧抽屉**（`?quoteId=`）。未来正式报价单是**独立业务对象**，不与渠道报价混用。 | 抽屉 + 报价单预埋为独立对象 | 01, 03, 05, 06 |
| **D4** | 接受（增门禁）。月结全屏非线性工作台；左环节导航**必须分组显示状态：未开始 / 处理中 / 已完成 / 有异常**。锁账前必须通过 **Readiness Check**；未完成必填环节时**锁账按钮禁用并展示阻塞项**。锁账确认键入文案改为 **`锁定 YYYY-MM`**（禁用英文 LOCK）。 | 详见 B 段 | 03, 06, 08 |
| **D5** | 接受（统一）。销售导入批次：**列表 → 抽屉快速预览 → 独立详情页 `/sales/import-batches/:batchId`**。确认入账后进入**独立批次详情页**。 | 三级下钻统一 | 01, 05, 06 |
| **D6** | 接受。解散 platform-admin：店铺与外部编码映射→商品中心主页内能力；外部系统连接配置→数据开放与集成中心；品牌→Product 属性；投流数据→费用账本。 | 同 Round 1 默认 | 01, 02, 07 |
| **D7** | 接受。工作台保留预警摘要 + 聚合页 `/workbench/alerts`；实际处理回到对应业务中心。 | 同 Round 1 默认 | 01, 02, 06 |

---

## B. 冲突裁决

| 编号 | 裁决 | 说明 |
|---|---|---|
| **C1（修改）** | **生产批次实际成本主入口归「库存与履约中心」`/inventory/production-batches`，由供应链负责。** Product 详情**只读**展示关联批次成本；成本与利润中心**只读**展示「测算成本 vs 实际批次成本」差异。产品经理维护 BOM 测算成本，供应链维护批次实际成本。 | 取消 Round 1 的 `/products/batches`；商品中心不再设批次成本录入页 |
| **C2** | 接受默认。渠道报价归销售运营中心 `/sales/quotes`，解散 `channel` 顶级中心。 | — |
| **C3** | 接受默认。归属配置 → `/sources/attribution`；按月归属执行/校正 → `/performance/attribution`；共用对象。 | — |
| **C4** | 接受默认。达人佣金规则 `/sales/commission-rules` 与员工提成规则 `/performance/commission-plans` 共用 CommissionRuleEditor、不共用入口。 | — |
| **C5** | 接受默认（= D6）。 | — |
| **C6** | 接受默认。`/` → `/workbench` 客户端 replace 重定向；`/dashboard` 兼容重定向。 | 见一致性修正 #6 |

---

## C. 跨文档一致性修正（全站 MUST）

| # | 规则 | 取代 |
|---|---|---|
| 1 | **Product Tab 统一 `?tab=`**，禁止混用子路径（`?tab=cost`/`?tab=price`/`?tab=sales-units`…）。 | Round 1 `05` 中 `/products/:id/cost` 示例作废 |
| 2 | **导入批次统一**：列表 → 预览抽屉 → 独立详情页。 | 统一 D5 |
| 3 | **抽屉 URL 参数统一描述性 ID**：`quoteId` / `batchId` / `userId` / `transactionId` / `packageId` / `dimId` 等（取代 Round 1 的 `obj`/`quote`/`txn`）。 | Round 1 `05` §3 query 命名 |
| 4 | **权限规则（三级，统一）**：① 无**模块查看**权限 → **隐藏导航 / Tab**；② 有模块权限但无**敏感字段**权限 → **保留结构并脱敏**；③ 有**查看**无**编辑**权限 → **只读**。 | 取代 Round 1「Tab 不因角色消失」表述——**模块级**无权限按①隐藏；字段级按②脱敏；编辑级按③只读 |
| 5 | **所有用户可见确认文案必须简体中文**（如锁账键入 `锁定 2026-05`）。 | 取代英文 `LOCK` |
| 6 | **SPA 旧路由用客户端 replace redirect**，不写 HTTP 301（除非服务器层另配）。 | 取代 Round 1 `08` 的「301」 |
| 7 | **术语**：用户可见 **Product → "产品"**；**Sales Unit → 首次"销售单元（组合 SKU）"，后续"销售单元"**。 | 全站文案统一 |

---

## D. 实施批次修正

原 Batch 1 拆分为 **1A + 1B**：

- **Batch 1A · IA、导航、路由**：11 中心、Sidebar（含 D1 角色级中心）、Topbar 月结条、路由表、客户端重定向、NotFound/NoPermission。
- **Batch 1B · 通用交互基础设施（不得推迟到 Batch 6）**：
  1. Tabs URL 同步；
  2. 抽屉深链（描述性 ID）+ 浏览器后退；
  3. FilterBar 主筛选 / 高级筛选 / Chips；
  4. Saved Views；
  5. DataTable 列显隐、密度、冻结列、分页；
  6. 列表筛选 / 排序 / 页码 / 滚动状态恢复；
  7. 高风险 ConfirmDialog 模板（简体中文键入确认）；
  8. Export Job / Export Log 基础模式。

后续 Batch 2–5 在 1A+1B 之上构建；Batch 6 仅做视觉精修与一致性回归，**不再首次引入**上述基础设施。

---

## E. 文档冻结状态

| 文档 | 版本 | 状态 |
|---|---|---|
| 00-readiness-check | v2.1 | Frozen |
| 01-revised-information-architecture | v2.1 | Frozen |
| 02-page-taxonomy | v2.1 | Frozen |
| 03-interaction-surface-matrix | v2.1 | Frozen |
| 04-filter-taxonomy | v2.1 | Frozen |
| 05-route-and-drilldown-model | v2.1 | Frozen |
| 06-key-page-wireframes | v2.1 | Frozen |
| 07-current-to-target-delta | v2.1 | Frozen |
| 08-codex-implementation-batches | v2.1 | Frozen |
| 09-decision-log | v2.1 | Frozen（本文件） |

> 冻结后变更须新增 decision-log 条目并 bump 版本；不得静默改写已冻结结论。

---

## F. Round 2 范围

- **Round 2A（本轮后续）**：App Shell / Sidebar / Topbar + 11 中心导航、工作台、销售导入、月结与校正——出 1440px 高保真 + 全状态。
- **Round 2B（待 2A 确认后）**：产品详情、渠道报价、利润看板。
