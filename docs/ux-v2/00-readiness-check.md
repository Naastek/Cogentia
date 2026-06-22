---
title: "Readiness Check｜UX Architecture v2"
version: "v2.1"
date: "2026-06-19"
stage: "第二阶段 · UX Architecture v2 · 第一轮"
status: "已确认 / Frozen（D1–D7、C1–C6 见 09-decision-log）"
---

# Readiness Check｜UX Architecture v2

> 本轮只设计 **UX Architecture v2**：信息架构、页面分类、交互载体、筛选、路由下钻与 6 个关键页面 Wireframe。
> 不重做品牌视觉、不推翻 Design Tokens、不写前端代码、不做全站高保真重绘、不修改 `docs/design/*`。
> 所有结论继承 Design Baseline v1（Design Contract / Tokens / Component Spec / Page Specs）。

---

## 1. 已读取材料确认

| # | 类别 | 文件 | 状态 |
|---|---|---|---|
| 1 | PRD（最高事实来源） | `retail_ops_prd_v1.0_for_design.md`（v1.0，1401 行） | ✅ 全文已读 |
| 2 | Design Baseline v1 · 契约 | `docs/design/01-design-contract.md` | ✅ 全文已读 |
| 3 | Design Baseline v1 · Tokens | `docs/design/02-design-tokens.md` | ✅ 全文已读 |
| 4 | Design Baseline v1 · 组件契约 | `docs/design/03-component-spec.md` | ✅ 全文已读 |
| 5 | Design Baseline v1 · 页面契约 | `docs/design/04-page-specs.md`（14 页） | ✅ 全文已读 |
| 6 | UX 审计 1 | `00-current-state-audit.md` | ✅ 全文已读 |
| 7 | UX 审计 2 | `01-route-and-navigation-inventory.md` | ✅ 全文已读 |
| 8 | UX 审计 3 | `02-interaction-surface-inventory.md` | ✅ 全文已读 |
| 9 | UX 审计 4 | `03-filter-and-view-inventory.md` | ✅ 全文已读 |
| 10 | UX 审计 5 | `04-prd-gap-matrix.md` | ✅ 全文已读 |
| 11 | 截图索引 | `screenshot-index.md`（27 张） | ✅ 全文已读 |
| 12 | 关键页面截图 | dashboard / sales-import / month-close / channel-quote / profit / product-detail 等 | ✅ 已逐张核对 |
| 13 | 当前前端实现 | `frontend/src/*`（路由、reservedCenters、CorePages、ProductDetailPage、ChannelQuotePage、ProfitDashboardPage、组件库） | ✅ 关键文件已读（仅用于评估现状，不修改） |

> 说明：`docs/design/05~08`（Codex handoff / sample specs / acceptance / brief）与 `tokens.json`、`component-props.ts` 作为落地参照已索引，未在本轮逐字引用，但所有交互结论与之兼容。

---

## 2. 文件缺失（Missing）

| 项 | 影响 | 处理方式 |
|---|---|---|
| `docs/design/04-page-specs.md` 只覆盖 14 页，PRD §4 列出 ~70 个页面位 | 客户来源、库存履约子页、集成中心子页、系统管理子页缺少逐页契约 | 本轮在 `01/02` 中补齐 IA 层归属，不展开逐页契约；逐页契约留待 v2 第二轮 |
| 截图缺少非管理员角色实景（除若干 shell 固定示例角色外，浏览器停留在 `系统管理员`） | 无法从截图直接验证角色自适应骨架 | 角色差异基于 PRD §3 + Contract §9 推导；在 `02/06` 标注权限差异，UAT 时按角色复测 |
| 销售导入「校验异常」专门区当前未渲染（仅 `异常池`，见 screenshot 19） | 无法核对现有异常处理 UI | 按 Page Spec §8 五步向导从头定义，不依赖现状 |
| 无现成「费用账本 / 达人利润 / 入出库 / 发货包裹」页面截图 | 这些是 IA 中需新增的页面位 | 按 PRD §4.7/4.8 + Page Spec §9/§12 定义结构 |

---

## 3. 文件冲突（Conflicts）

以下为不同事实来源之间的不一致，已按「PRD > Design Contract > 现状实现」优先级处理；冲突点列出供确认：

| # | 冲突 | 来源 A | 来源 B | 本轮处理（默认） |
|---|---|---|---|---|
| C1 | **批次实际成本**页归属 | PRD §4.3 放在「商品中心」 | PRD §4.8 又列在「成本与利润中心」 | 主归属「商品中心」（数据录入，供应链负责），「成本与利润中心」以只读引用 + 跳转呈现 |
| C2 | **渠道报价**归属 | PRD §4.5 放在「销售运营中心」 | 现状放在 `channel` 中心；Page Spec §6 标题「渠道报价管理页」未绑定中心 | 归属「销售运营中心」；删除现状 `channel` 顶级中心 |
| C3 | **业绩归属配置**归属 | PRD §4.6「客户与业务来源中心」（P0） | PRD §4.9「业绩与提成中心」含「业绩归属管理」 | 配置规则放「客户与业务来源中心」，按月归属执行/校正放「业绩与提成中心」，两处共用同一数据对象，互相跳转（详见 `01` C3 解析） |
| C4 | **达人佣金规则**归属 | PRD §4.5「销售运营中心」(达人合作规则) | Page Spec §7 命名「达人佣金规则页」，与「业绩与提成」的提成规则共用 `CommissionRuleEditor` | 主归属「销售运营中心」；与「业绩与提成」提成规则共用组件、不共用入口 |
| C5 | **平台店铺 / 品牌**中心（现状 `platform-admin`） | PRD 11 中心中**无**此中心 | 现状 `frontend/.../CorePages.tsx:2314-2861` 存在 | 解散：外部编码/店铺映射并入「商品中心主页内能力」+「数据开放与集成中心(外部系统映射)」；品牌作为 Product 属性；该中心从导航移除 |
| C6 | **Dashboard 路径别名** | 现状 `/` 与 `/dashboard` 同页 | Contract §3 要求工作台为结论先行聚合页 | 保留 `/` → `/workbench` 别名，重做为 PRD 工作台；`/dashboard` 作为兼容重定向 |

---

## 4. 版本冲突（Version Conflicts）

| 项 | 说明 | 处理 |
|---|---|---|
| `retail_ops_prd_v1.0_for_design.md` 与 `retail_ops_prd_v1.0_for_design-5cb4d893.md` 两份并存 | 文件名 hash 后缀疑为同版本副本 | 以无后缀 `retail_ops_prd_v1.0_for_design.md` 为准；如两者内容有差异请指明 |
| Design Baseline 标注 v1.0；本轮产出标注 **UX Architecture v2** | v2 是 IA/交互架构修订，**不修改** v1 tokens/组件契约数值 | v2 文档全部写入 `docs/ux-v2/`，不触碰 `docs/design/*` |
| 现状代码 `reservedCenters.ts` = 8 中心 + `operations`，与 PRD 11 中心不符 | 这是本轮要修复的核心差距，非"版本"差异 | 在 `01` 给出 8→11 中心与全路由映射 |

---

## 5. 需你决策的关键问题（Decisions Needed）

> 以下每项我都给了**默认方案**并据此完成本轮 `01–08`。若默认不符合预期，回复编号即可，我在下一轮调整。

> **以下决策已在 Round 1 评审中裁决，最终结论见 `09-decision-log.md`。** 下表保留原始默认方案以备溯源；裁决摘要：D1 接受（按角色显形）· D2 接受修订（`?tab=` 唯一入口 + 列表可选列/Saved Views）· D3 接受 · D4 接受+门禁（Readiness Check、键入 `锁定 YYYY-MM`）· D5 接受（统一独立详情页）· D6 接受 · D7 接受 · **C1 修改（批次成本主入口归 `/inventory/production-batches`）**。

| # | 决策点 | 默认方案 | 备选 |
|---|---|---|---|
| **D1** | 「客户与业务来源中心」P0 是否在导航显形？ | **显形**，但 P0 只放「业绩归属配置」「业务来源配置」两页；客户/联系人列表预埋不显形 | 整中心 P0 隐藏，业绩归属配置临时并入「业绩与提成中心」 |
| **D2** | BOM 成本 / 价格体系 是否需要独立顶级页，还是只做 Product 详情 Tab？ | **Product 详情 Tab + 深链路由**（`/products/:id/cost`），不另设顶级列表页 | 在「成本与利润中心」再设全产品成本/价格汇总页 |
| **D3** | 渠道报价详情用**独立详情页**还是**抽屉**？ | **抽屉**（含 VersionTimeline），符合 Page Spec §6；但提供 `?quote=ID` 可深链的抽屉 | 升级为独立详情页 `/sales/quotes/:id` |
| **D4** | 月结校正工作台按「环节左导航 + 右校正区」全屏，还是按「向导步骤条」？ | **左环节导航 + 右 ChangeDiffPanel** 全屏工作台（环节可跳转、非强制线性） | 强制线性步骤条（同销售导入向导形态） |
| **D5** | 销售导入向导完成后落地到哪？ | 落到**批次详情**（`/sales/import-batches/:id`），并在批次列表高亮新批次 | 落回批次列表顶部 |
| **D6** | 平台店铺/品牌（现 `platform-admin`）解散方案是否接受？ | **接受解散**（见 C5） | 保留为「数据开放与集成中心」下的二级页 |
| **D7** | 工作台「预警中心」是独立路由还是工作台内区块？ | **工作台内区块 + 聚合页 `/workbench/alerts`**，点分类钻取到各中心异常池 | 仅工作台内区块，不设聚合页 |

---

## 6. 本轮交付物清单（写入 `docs/ux-v2/`）

| 文件 | 内容 | 状态 |
|---|---|---|
| `00-readiness-check.md` | 本文件 | ✅ |
| `01-revised-information-architecture.md` | 11 中心、一二级导航、页面归属、当前→目标路由映射 | ✅ |
| `02-page-taxonomy.md` | 每页分类 / 主要用户 / 核心任务 / 不应承载内容 | ✅ |
| `03-interaction-surface-matrix.md` | 每个操作的载体选择与理由、高风险标记 | ✅ |
| `04-filter-taxonomy.md` | 视图 Tabs / 主次筛选 / Chips / Saved Views / 排序 / 列设置 / 状态保持 | ✅ |
| `05-route-and-drilldown-model.md` | 列表→预览→详情、抽屉关闭返回、URL 状态、面包屑、跨对象跳转、筛选保持 | ✅ |
| `06-key-page-wireframes.md` | 6 个关键页面结构化 Wireframe | ✅ |
| `07-current-to-target-delta.md` | 保留/移动/拆开/删除/补充，引用截图与审计，P0/P1/P2 | ✅ |
| `08-codex-implementation-batches.md` | 6 个实现批次：文件范围/前置/禁改/验收/截图清单/回归 | ✅ |

---

## 7. 设计约束（贯穿全部交付物）

- 继承现有 Design Tokens 与组件契约，不新增视觉数值。
- 用户界面保持简体中文。
- Hover 只承载辅助信息，不作为关键操作唯一入口。
- 多步骤核心流程（销售导入、月结校正）使用独立全屏工作流页面。
- 同上下文查看 / 轻量编辑优先使用抽屉。
- 高风险确认（锁账、反结账、作废、删 Key、敏感导出）使用弹窗 ConfirmDialog。
- Tooltip 只解释口径，不承载核心业务数据。
- 不允许通过简单增加卡片解决信息架构问题。
- 非物理删除：所有"删除"映射为作废 / 停用 / 归档 / 反结账。

> **第一轮完成后停止**，等待你确认 Revised IA、Interaction Surface Matrix 与 6 个关键页面 Wireframe，再进入高保真或 Codex 落地。
