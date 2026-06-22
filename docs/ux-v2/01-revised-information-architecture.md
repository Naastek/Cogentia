---
title: "01｜Revised Information Architecture v2"
version: "v2-draft"
date: "2026-06-19"
source_of_truth: "retail_ops_prd_v1.0_for_design.md §4 · docs/design/01-design-contract.md §2 · 09-decision-log.md"
version: "v2.1"
date: "2026-06-19"
status: "已确认 / Frozen"
---

# 01｜Revised Information Architecture v2

> 目标：把现状 **8 中心 + `经营管理(operations)`** 修正为 PRD §4.1 的 **11 个固定业务中心**，让 11 个业务对象的稳定骨架正确落地，并给出**当前路由 → 目标路由**的完整映射。
> 约束：顶级中心严格 = 11，不得新增；导航深度 ≤ 3（`中心 → 页面 → 详情`）；预埋对象不显形。

---

## 1. 顶级导航：11 中心（最终）

| # | 中心 | 中心路由前缀 | 核心对象 | 主要角色 | P0 显形 |
|---|---|---|---|---|---|
| 1 | 工作台 | `/workbench` | 聚合（无独立对象） | 全角色 | ✅ |
| 2 | 产品中心 | `/products` | products / cost_versions / price_versions / production_batches | 产品经理、零售总监 | ✅ |
| 3 | 商品中心 | `/sales-units` | sales_units / components / external_code_mappings / channel_listings | 电商经理、供应链、销售助理 | ✅ |
| 4 | 销售运营中心 | `/sales` | import_batches / sales_orders / order_items / refunds / channel_quotes / influencer_commission_rules | 销售助理、电商经理、销售 | ✅ |
| 5 | 客户与业务来源中心 | `/sources` | performance_attributions(配置) / business_source / accounts / contacts | 销售助理、市场经理、总监 | ✅（仅 2 页） |
| 6 | 库存与履约中心 | `/inventory` | warehouse_inventory / inventory_transactions / shipments / packages / express_costs | 供应链 | ✅ |
| 7 | 成本与利润中心 | `/profit` | profit_snapshots / cost_snapshots / expense_ledger | 零售总监、财务、销售助理 | ✅ |
| 8 | 业绩与提成中心 | `/performance` | performance_attributions / commission_plans / settlements / adjustments | 总监、销售助理、各业绩归属人 | ✅ |
| 9 | 月结与校正中心 | `/month-close` | month_close_snapshots / 各业务快照 / diff | 销售助理、零售总监 | ✅ |
| 10 | 数据开放与集成中心 | `/integration` | api_keys / api_access_logs / import_templates / export_logs / connectors | 系统管理员、总监 | ✅ |
| 11 | 系统管理中心 | `/system` | users / roles / permissions / operation_logs / business_rules / backups | 系统管理员、总监 | ✅ |

**导航全局元素（非中心）**
- Topbar 常驻：系统名 / 中心面包屑 · **月结状态卡片（MUST 常驻）** · 全局预警入口（计数 Badge）· 角色标识 · 用户菜单。
- Sidebar：11 中心（图标 + 名 + 异常计数 Badge）→ 展开二级页；折叠态 hover 浮层。
- `/dev/design-system`：设计系统预览，**保留在业务导航之外**（仅开发可达）。

---

## 2. 一级 / 二级导航与页面归属

> 规则：**二级 = 侧边栏可见页面入口**；对象**详情**、**Tab**、**抽屉**、**工作流**不是二级导航项（详见 `02/05`）。「预埋」= 数据/权限码留存但 P0 不显入口。

### 1. 工作台 `/workbench`
| 二级页 | 路由 | 说明 |
|---|---|---|
| 首页总览 | `/workbench` | KPI + 月结状态卡 + 预警摘要 + 我的待办 + 趋势图（结论先行聚合页） |
| 预警中心 | `/workbench/alerts` | 库存预警 / 成本缺失 / 低于底价 / 数据异常 分类聚合，钻取至各中心异常池 |

### 2. 产品中心 `/products`
| 二级页 | 路由 | 说明 |
|---|---|---|
| 产品列表 | `/products` | 产品主数据、生命周期、状态 |
| Product 详情 | `/products/:id` | Tab（`?tab=`）：概览 / BOM 成本 / 价格体系 / 关联商品 / 库存 / 销售与利润 / 操作日志 |

> 产品中心由产品经理维护产品资料、BOM 测算、价格体系和生命周期。BOM 成本历史、价格体系 = Product 详情 Tab，**唯一编辑入口**；统一 `?tab=cost` / `?tab=price`（D2）。**禁用** `/products/:id/cost` 子路径。生产批次实际成本不再归产品中心（C1 修改：主入口归库存与履约中心 `/inventory/production-batches`）。术语：用户可见文案 Product→“产品”。

### 3. 商品中心 `/sales-units`
| 二级页 | 路由 | 说明 |
|---|---|---|
| 商品列表 | `/sales-units` | 统一销售/出库单位；组成结构、外部编码、包装条码、渠道发布、异常处理通过详情 Tab、批量操作、抽屉和弹窗组织 |

> 商品中心由供应链、电商和销售助理维护商品 SKU/销售单元。`/sales-units` 继续作为内部路由和 API 命名，用户侧呈现为「商品中心 / 商品列表」；不再把外部编码映射、渠道发布状态、编码异常池拆成侧边栏二级页。

### 4. 销售运营中心 `/sales`
| 二级页 | 路由 | 说明 |
|---|---|---|
| 销售数据导入 | `/sales/import`（向导，全屏）+ `/sales/import-batches`（批次列表） | 5 步 ImportWizard；批次/映射/原始文件/异常留存 |
| 销售订单列表 | `/sales/orders` | 订单级数据 |
| 销售明细列表 | `/sales/order-items` | Sales Unit 明细（命中成本/价格/报价快照） |
| 退款 / 退货管理 | `/sales/refunds` | 部分退款 / 仅退款 / 退货退款 |
| 渠道报价管理 | `/sales/quotes`（+ `?quote=ID` 抽屉） | 当前生效/历史报价、低于底价风险、VersionTimeline（C2 归属此处） |
| 达人合作规则 | `/sales/commission-rules` | 达人佣金模式/费率/阶梯（C4，复用 CommissionRuleEditor） |

### 5. 客户与业务来源中心 `/sources`（P0 仅 2 页；D1：按角色显形 — 销售/市场经理/销售助理/零售总监可见，无关角色隐藏）
| 二级页 | 路由 | 说明 | 阶段 |
|---|---|---|---|
| 业绩归属配置 | `/sources/attribution` | 业绩归属规则（人/比例/来源），执行/校正在业绩中心（C3） | P0 |
| 业务来源配置 | `/sources/business-source` | 电商/销售/市场 PR/线下来源字典 | P0 |
| 客户列表 | `/sources/customers` | 企业客户/渠道/机构/达人/PR | P1（预埋不显形） |
| 联系人列表 | `/sources/contacts` | 联系人资料与归属人 | P1（预埋不显形） |

### 6. 库存与履约中心 `/inventory`
| 二级页 | 路由 | 说明 |
|---|---|---|
| 库存总览 | `/inventory` | Tab：当前库存 / 分仓库存 / 库存预警 |
| 入库管理 | `/inventory/inbound` | 生产/采购/退货入库 |
| 出库管理 | `/inventory/outbound` | 销售/样品/赠品/报损/内部 |
| 发货包裹 | `/inventory/shipments` | 一单多仓、多包裹、快递单号 |
| 快递成本 | `/inventory/express-costs` | 包裹级快递费、快递账单导入 |
| 仓库管理 | `/inventory/warehouses` | 仓库档案、状态、地区 |
| 生产批次实际成本 | `/inventory/production-batches` | 供应链录入的生产批次实际成本（C1 修改：主入口归此处；产品经理维护 BOM 测算成本，供应链维护批次实际成本） |

### 7. 成本与利润中心 `/profit`
| 二级页 | 路由 | 说明 |
|---|---|---|
| 利润与费用看板 | `/profit` | KPI + ProfitWaterfall + 多维明细（样板页三） |
| 达人利润看板 | `/profit/influencers` | 按达人查看销售/佣金/费用/利润 |
| 费用账本 | `/profit/expenses` | 平台佣金/投流/达人佣金/提成等费用 |
| 销售成本快照 | `/profit/cost-snapshots` | 销售命中的成本版本快照（只读追溯） |

> 商品毛利 / 履约后利润 / 渠道贡献利润 = 看板内维度切换，不另设页。BOM 测算成本只读引用产品中心；批次实际成本只读引用库存与履约中心，并提供「测算成本 vs 实际批次成本」差异（C1）。

### 8. 业绩与提成中心 `/performance`
| 二级页 | 路由 | 说明 |
|---|---|---|
| 业绩看板 | `/performance` | Tab：个人业绩 / 团队业绩 |
| 业绩归属管理 | `/performance/attribution` | 按月归属执行/校正（AttributionEditor）；规则来自 `/sources/attribution`（C3） |
| 提成规则管理 | `/performance/commission-plans` | 版本化提成规则（CommissionRuleEditor + VersionTimeline） |
| 提成结算 | `/performance/settlements` | Tab：提成试算 / 提成结算 / 调整记录 |

### 9. 月结与校正中心 `/month-close`
| 二级页 | 路由 | 说明 |
|---|---|---|
| 月结批次列表 | `/month-close` | 每月批次、状态流、差异概览 |
| 月结校正工作台 | `/month-close/:batchId` | 全屏工作台：左环节导航（销售/发货/退款/退货/快递/成本/费用/归属/差异/锁账）+ 右 ChangeDiffPanel（D4 默认） |

### 10. 数据开放与集成中心 `/integration`
| 二级页 | 路由 | 说明 |
|---|---|---|
| API Key 管理 | `/integration/api-keys` | Tab：API Key 列表 / Scope 管理 / 调用日志 |
| 导入模板管理 | `/integration/import-templates` | 各平台导入字段模板 |
| 外部系统映射 | `/integration/connectors` | 平台/仓库/OA/龙虾等外部系统配置（含原 platform-admin 店铺映射，C5） |
| 导出记录 | `/integration/export-logs` | 所有 Excel 导出审计 |
| Webhook 预留 | — | 预埋不显形 |

### 11. 系统管理中心 `/system`
| 二级页 | 路由 | 说明 |
|---|---|---|
| 用户管理 | `/system/users` | 创建/禁用/重置密码（联动 API Key 失效） |
| 角色管理 | `/system/roles` | 角色与权限集合 |
| 权限矩阵 | `/system/permissions` | 角色 × 9 权限层（PermissionMatrix，敏感权限二次确认） |
| 操作日志 | `/system/audit-logs` | 关键操作审计（AuditLogTimeline） |
| 指标字典 | `/system/metrics-dictionary` | 销售额/净销售额/毛利/贡献利润等口径 |
| 业务规则配置 | `/system/business-rules` | 成本匹配/提成/月结/报价低价规则 |
| 自动备份 | `/system/backups` | Tab：备份状态 / 恢复测试记录 |

---

## 3. 当前路由 → 目标路由映射（完整）

> 「动作」：**保留**（同义沿用）/ **移动**（换中心）/ **改造**（页面职责变）/ **拆分**（一页拆多页）/ **解散**（中心移除）/ **新增**（PRD 要求但现状缺）。

| 现状路由 | 现状中心 | 目标路由 | 目标中心 | 动作 | 关键变化 |
|---|---|---|---|---|---|
| `/` | dashboard（别名） | `/workbench` | 工作台 | 改造 | 别名重定向到工作台聚合页 |
| `/dashboard` | dashboard | `/workbench`（`/dashboard` 兼容重定向） | 工作台 | 改造 | 表格页 → KPI+月结+预警+待办+趋势 |
| `/products` | product | `/products` | 产品中心 | 保留 | 删除物理删除，改作废/停用 |
| `/products/:id` | product（动态） | `/products/:id` | 产品中心 | 改造 | 删除「权限展示区」旧展示区；Tab 标准化 |
| `/sales-units` | product | `/sales-units` | **商品中心** | 移动 | 从产品中心移出，作为商品中心主页；复杂能力沉到详情 Tab/抽屉/批量操作 |
| `/channel-quotes` | channel | `/sales/quotes` | **销售运营中心** | 移动+改造 | 删费用规则/旧展示区；create/edit/void 接真实流程 |
| `/sales-import` | sales（标题"销售报表"） | `/sales/import` + `/sales/import-batches` | 销售运营中心 | 改造+拆分 | 单页 → 5 步向导 + 批次列表；销售状态看板拆到销售明细 |
| `/inventory` | inventory | `/inventory`(+ inbound/outbound/shipments/express-costs/warehouses) | 库存与履约中心 | 拆分 | 单页 → 总览 Tab + 5 个履约子页 |
| `/month-close` | **operations** | `/month-close` + `/month-close/:batchId` | 月结与校正中心 | 移动+改造 | 出经营管理中心；内联面板 → 全屏校正工作台 + 锁账强确认 |
| `/performance` | **operations** | `/performance`(+ attribution/commission-plans/settlements) | 业绩与提成中心 | 移动+拆分 | 出经营管理中心；接 AttributionEditor / CommissionRuleEditor |
| `/profit-dashboard` | **operations** | `/profit` | 成本与利润中心 | 移动+改造 | 出经营管理中心；去"测试"标签；详情抽屉补 mini 瀑布/费用账本 |
| `/data-integration/api-keys` | **operations** | `/integration/api-keys` | 数据开放与集成中心 | 移动+改造 | 出经营管理中心；补 create/disable/一次性密钥/导出日志 |
| `/account/users` | account-admin | `/system/users` | 系统管理中心 | 移动 | 用户删除 → 停用/归档；权限保存加确认/日志 |
| `/account/permissions` | account-admin（侧栏无） | `/system/permissions` | 系统管理中心 | 移动 | 纳入侧边栏；保存加 diff/确认/日志 |
| `/settings/platform-brands` | **platform-admin** | 解散 → `/sales-units/external-codes`（店铺映射）/ `/integration/connectors`（外部系统）/ Product 品牌属性 | — | 解散 | 该中心从导航移除（C5/D6） |
| `/system/users-roles` | account-admin（侧栏无） | 合并入 `/system/users` + `/system/roles` | 系统管理中心 | 解散 | 删除重复占位路由 |
| `/dev/design-system` | operations | `/dev/design-system` | 业务导航外 | 保留 | 不出现在业务侧边栏 |

### 新增路由（PRD 要求、现状缺失）
| 目标路由 | 中心 | 说明 |
|---|---|---|
| `/workbench/alerts` | 工作台 | 预警聚合页 |
| `/inventory/production-batches` | 库存与履约中心 | 批次实际成本（C1 修改，供应链录入；商品中心/成本中心只读引用） |
| `/sales-units/:id` | SKU 中心 | Sales Unit 对象详情（现状只有抽屉） |
| `/sales-units/external-codes`·`/listings`·`/code-anomalies` | SKU 中心 | 编码/发布/异常池 |
| `/sales/orders`·`/order-items`·`/refunds`·`/commission-rules` | 销售运营中心 | 订单/明细/退款/达人规则 |
| `/sources/attribution`·`/business-source` | 客户来源中心 | 业绩归属与来源配置 |
| `/inventory/inbound`·`/outbound`·`/shipments`·`/express-costs`·`/warehouses` | 库存履约中心 | 履约子页 |
| `/profit/influencers`·`/expenses`·`/cost-snapshots` | 成本利润中心 | 达人利润/费用账本/成本快照 |
| `/performance/attribution`·`/commission-plans`·`/settlements` | 业绩提成中心 | 归属/规则/结算 |
| `/integration/import-templates`·`/connectors`·`/export-logs` | 集成中心 | 模板/连接器/导出日志 |
| `/system/roles`·`/audit-logs`·`/metrics-dictionary`·`/business-rules`·`/backups` | 系统管理中心 | 角色/日志/字典/规则/备份 |

---

## 4. 路由规范（贯穿全站）

1. **未知路由** → `NotFoundState` 整页（**禁止**回退 Dashboard，暴露配置错误）。
2. **无权限 URL** → `NoPermissionState` 整页（不跳 404 掩盖权限）。
3. **对象详情统一**：`/{center}/{collection}/:id`，同一对象任何列表点入结构一致。
4. **Tab 用 query 同步**：`/products/:id?tab=cost`（统一 `?tab=`，**禁用** `/products/:id/cost` 子路径），由 `Tabs syncUrl` 统一，禁止逐页手写 `history.replaceState`。
5. **抽屉用描述性 ID query**：`/sales/quotes?quoteId=Q-2026-0481`（`quoteId`/`batchId`/`userId`/`transactionId` 等），可深链、可后退关闭（详见 `05`）。
6. **旧路由重定向**：`/` → `/workbench` 等用**客户端 replace redirect**，不写 HTTP 301（除非服务器层另配）。
7. **筛选/分页入 URL**：列表筛选、排序、页码序列化到 query，返回列表时还原（详见 `04/05`）。
8. **预埋不显形**：报价单（独立对象）、OA、Webhook、客户/联系人(P1) 数据与权限码存在，但 P0 侧边栏无入口、页面无可见动作。
9. **中心级角色门禁（D1）**：客户与业务来源中心仅对销售、市场经理、销售助理、零售总监显形，无关角色不显示该中心。

---

## 5. 关键冲突解析

**C1 批次实际成本（修改）**：录入主页放「库存与履约中心 `/inventory/production-batches`」（供应链负责录入）；产品中心 Product 详情**只读**展示关联批次成本；成本与利润中心**只读**展示「测算成本 vs 实际批次成本」差异。产品经理维护 BOM 测算成本（销售毛利口径），供应链维护批次实际成本（记录/差异分析），两者不互覆盖。

**C2 渠道报价**：归「销售运营中心 `/sales/quotes`」。删除现状独立 `channel` 顶级中心——它只承载报价一页，不构成 PRD 中心。

**C3 业绩归属（配置 vs 执行）**：
- **配置**（谁可被归属、默认来源、比例模板）→ 客户与业务来源中心 `/sources/attribution`。
- **执行/校正**（某月某笔销售归给谁、AttributionEditor、合计 100% 校验、锁后走调整）→ 业绩与提成中心 `/performance/attribution`，月结校正中再次校验。
- 两处共用 `performance_attributions` 对象，互相跳转；不重复造数据。

**C4 达人佣金规则 vs 提成规则**：同一 `CommissionRuleEditor` 组件，两个入口、两类对象——达人佣金（`influencer_commission_rules`，销售运营中心）与员工提成（`commission_plans`，业绩与提成中心）口径不同，不合并入口。

**C5 platform-admin 解散**：店铺=外部编码映射的 `shop_name` 维度 → SKU 中心；平台连接配置 → 集成中心；品牌 → Product 属性字段。投流数据 → 费用账本（成本利润中心）。该中心不再作为顶级。
