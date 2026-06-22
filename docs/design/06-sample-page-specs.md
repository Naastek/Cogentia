---
title: "Sample Pages — Deep Spec｜3 个样板页深化设计"
version: "1.0"
depends_on: ["01-design-contract.md", "02-design-tokens.md", "03-component-spec.md", "04-page-specs.md"]
note: "Product 详情页 / 渠道报价管理页 / 利润与费用看板 的前端可实现深化版。含精确布局栅格、组件组合、Backend Seed Data、Codex 实现步骤、验收标准。"
---

# 3 个样板页深化设计（前端可实现）

> 本文是 `04-page-specs.md` 中 3 个样板页的工程深化版。每页输出 13 项：页面目标 / 用户心智 / 信息架构 / 组件组合 / KPI 区 / 主表格字段 / 详情抽屉结构 / 状态设计 / 权限差异 / 交互流程 / Backend Seed Data / Codex 实现步骤 / 验收标准。
> 布局以 px / token 描述，组件名对齐 `03-component-spec.md`，颜色/尺寸引用 `02-design-tokens.md`。所有页面外层均在 `AppShell` 内。

---

# 页面一：Product 详情页

## 1.1 页面目标
以单个 Product 为中心，把"资料 / 生命周期 / BOM 成本史 / 价格体系 / 关联 Sales Unit / 库存 / 销售与利润 / 日志"集中到一个可追溯的对象主页。产品经理在此维护成本与价格版本；总监/高层一屏看懂该产品经营表现。

## 1.2 用户心智
- **产品经理（编辑者）**："这个产品现在成本多少、底价多少、卖得怎么样、哪个 SU 在卖；我要改成本/价格但不能污染历史。"
- **零售总监 / 高层（只读）**："这个产品健康吗——库存够不够、毛利正不正常、最近趋势如何。"
- 共同心智：**先看结论（KPI），再看版本与明细**；任何数字要能点开看来源版本。

## 1.3 页面信息架构
```text
AppShell
└─ Content
   ├─ PageHeader  [面包屑 产品中心/Product/详情] [标题=产品名 + product_code + 生命周期Badge + 锁标记?]
   │              [主操作: 编辑] [次操作: 生命周期变更 · 更多▾(停用/归档)]
   ├─ KPI 区 (5 卡, grid 5×1, gap space.5)
   ├─ Tabs  [概览 · BOM成本(6) · 价格体系 · 关联SU(3) · 库存 · 销售与利润 · 日志]
   └─ TabPanel (懒加载, URL 同步 ?tab=)
```
栅格：内容区左右 padding `space.7`(24)；KPI grid `repeat(5, 1fr)` / gap 16；Tab 面板单列；版本类 Tab 用左 VersionTimeline(360px) + 右详情(flex) 双栏。

## 1.4 组件组合方式
| 区域 | 组件 |
|---|---|
| 顶部 | `PageHeader`（status=生命周期，locked=该月相关数据锁定时） |
| KPI | 5× `KpiCard`（format=money/quantity/percent，sensitive 受字段权限） |
| 分段 | `Tabs`（syncUrl，count badge） |
| 概览 | 字段网格（label/value，value 用值原子） |
| BOM 成本 | 左 `VersionTimeline` + 右"当前成本卡" + `ChangeDiffPanel`(版本对比) |
| 价格体系 | `VersionTimeline` + 5 类价格卡 |
| 关联 SU | `DataTable`（standard） |
| 库存 | `DataTable`（compact，分仓） |
| 销售与利润 | 折线图(chart token) + `ProfitWaterfall`(产品口径) |
| 日志 | `AuditLogTimeline` |
| 抽屉 | `DetailDrawer`（版本详情 / SU 速览） |
| 操作确认 | `ConfirmDialog`（停用/归档） |

## 1.5 KPI 区域（5 卡）
| 卡 | 字段 | format | 状态联动 | 钻取 |
|---|---|---|---|---|
| 当前 BOM 成本 | est_bom_cost | money | — | →BOM 成本 Tab |
| 当前底价/标准价 | floor_price / standard_price | money | 底价缺失→warning | →价格 Tab |
| 总库存 | total_stock(+预警) | quantity | 低于安全→warning | →库存 Tab |
| 近30天销量 | qty_30d | quantity | — | →销售 Tab |
| 近30天商品毛利 | gross_profit_30d | money + trend | 负→danger | →利润 Tab |

## 1.6 主表格字段（关联 Sales Unit）
| 列 | key | 类型 | 冻结/对齐 |
|---|---|---|---|
| Sales Unit ID | sales_unit_id | text | 冻结左 |
| 名称 | name | text | — |
| 组成 | components_summary | text | — |
| 渠道发布 | listing_status | status | — |
| 近30天销量 | qty_30d | quantity | 右 |
| 净销售额 | net_sales_30d | money | 右 |
| 状态 | status | status | — |
| 操作 | — | 按钮(查看) | 冻结右 |

## 1.7 详情抽屉结构
**A. 成本/价格版本详情抽屉**（点 VersionTimeline 节点）
```text
DetailDrawer (width md)
├─ Header: 版本号 + StatusBadge(已生效/待确认/已失效) + 关闭
├─ Section 快照字段: 单位成本/各类价格 (MoneyText) · 生效区间(DateText)
├─ Section 变更: change_reason · created_by · approved_by · created_at
├─ Section 影响: 命中销售记录数 + "仅影响生效后销售" 说明
└─ Footer: [作废](danger, perm=cost.void) · [对比上一版]
```
**B. Sales Unit 速览抽屉**（点关联 SU 行）
```text
Header: SU 名 + 状态  →  组件构成 / 渠道发布 / 近30天销量+毛利  →  Footer: [打开 SU 详情页]
```

## 1.8 状态设计
- 生命周期 Badge：草稿/打样中/测试中/准备上市=pending；已上市/启用=active；暂停销售=warning；清货=warning；下架/归档=archived。
- 版本节点：当前生效=active 高亮置顶；待确认=pending；已失效/作废=archived。
- KPI：底价缺失/库存预警=warning；毛利为负=danger；无数据=`—`。
- 月结锁定：若该产品某月数据已锁账，相关利润/成本快照区显示 `locked` 锁标记，编辑入口禁用。

## 1.9 权限差异
| 角色 | 可见/可操作 |
|---|---|
| 产品经理 | 编辑资料/生命周期；新增成本&价格版本；提交确认（确认生效需审批权限） |
| 零售总监 | 全只读 + 确认生效（审批） + 停用/归档 |
| 电商经理/供应链 | 只读 Product 资料（不可改）；可见关联 SU |
| 高层查看者 | 全只读 + Excel 导出；写操作按钮隐藏 |
| 无字段权限者 | 成本/底价/毛利 KPI 与列脱敏为 `¥••••` |

## 1.10 交互流程（关键）
**新增 BOM 成本版本**：
```text
BOM成本 Tab → [新增成本版本] → 抽屉表单(单位成本/生效时间/变更原因)
→ 保存为草稿(status=draft) → [提交待确认](pending)
→ 总监 [确认生效] → ConfirmDialog → 写 version(status=effective) + 旧版自动 effective_to + 日志
→ VersionTimeline 刷新, 新版高亮置顶
```
纠错：不可编辑已生效版本 → 走 [作废] + 新版本 或 cost_adjustments。

## 1.11 Backend Seed Data 示例
```json
{
  "product": {
    "product_id": "P-10293", "product_code": "WCG-PRO-01",
    "product_name": "无线充电器 Pro", "specification": "15W / Type-C",
    "category": "数码配件", "unit": "件", "lifecycle_stage": "已上市",
    "product_owner_id": "U-PM-02", "is_sellable": true,
    "is_stock_managed": true, "is_cost_required": true, "status": "启用"
  },
  "kpi": {
    "current_bom_cost": 38.50, "floor_price": 79.00, "standard_price": 129.00,
    "total_stock": 4820, "stock_warning": false,
    "qty_30d": 1260, "gross_profit_30d": 96420.00, "gross_profit_trend": 12.4
  },
  "cost_versions": [
    { "cost_version_id": "CV-12", "version_no": "v6", "estimated_bom_cost": 38.50,
      "effective_from": "2026-05-01", "effective_to": null, "status": "已生效",
      "change_reason": "原料涨价", "created_by": "U-PM-02", "approved_by": "U-DIR-01",
      "created_at": "2026-04-28T10:12:00+08:00", "hit_sales_count": 1260 },
    { "cost_version_id": "CV-11", "version_no": "v5", "estimated_bom_cost": 36.00,
      "effective_from": "2026-02-01", "effective_to": "2026-04-30", "status": "已失效",
      "change_reason": "包材优化", "created_by": "U-PM-02", "approved_by": "U-DIR-01",
      "created_at": "2026-01-26T09:00:00+08:00", "hit_sales_count": 3840 }
  ],
  "price_version": {
    "version_no": "v4", "effective_from": "2026-04-01", "status": "已生效",
    "msrp": 149.00, "standard_price": 129.00, "channel_guidance_price": 119.00,
    "floor_price": 79.00, "internal_reference_price": 69.00
  },
  "related_sales_units": [
    { "sales_unit_id": "SU-001", "name": "无线充电器 Pro 单品", "components_summary": "P-10293 ×1",
      "listing_status": "已上架", "qty_30d": 980, "net_sales_30d": 113420.00, "status": "启用" },
    { "sales_unit_id": "SU-002", "name": "无线充电器 Pro 双件装", "components_summary": "P-10293 ×2",
      "listing_status": "已上架", "qty_30d": 210, "net_sales_30d": 48300.00, "status": "启用" },
    { "sales_unit_id": "SU-014", "name": "充电套装(含线)", "components_summary": "P-10293 ×1 + P-10377 ×1",
      "listing_status": "暂停销售", "qty_30d": 70, "net_sales_30d": 12880.00, "status": "停用" }
  ]
}
```

## 1.12 Codex 实现步骤
1. 路由 `features/product/ProductDetailPage.tsx`，注册到产品中心，`?tab=` 同步。
2. 装配 `PageHeader`（status=lifecycle_stage，主操作"编辑"权限 `product.edit`）。
3. KPI 区：5× `KpiCard`，sensitive 字段经 `usePermission('product.field.view')` 脱敏。
4. `Tabs`（概览/成本/价格/关联SU/库存/销售利润/日志），懒加载各 panel。
5. 成本 Tab：`VersionTimeline`(cost_versions) + 当前成本卡 + 节点点击开 `DetailDrawer`。
6. 关联 SU Tab：`DataTable`，frozenLeft=1 frozenRight=1，行点击开 SU 速览抽屉。
7. 接 backend seed：`backend seed/handlers/product.ts` 返回上方 backend seed；错误 id `P-ERR` 触发 500，无权限角色返回脱敏。
8. 写操作走 `ConfirmDialog` + 乐观/确认策略；新增版本只增不改。

## 1.13 验收标准
- [ ] 不滚动即见 5 KPI + 生命周期状态。
- [ ] 成本/价格 Tab 当前版本高亮置顶，历史版本只读不可编辑。
- [ ] 点任一成本数字可打开命中版本详情。
- [ ] 关联 SU 表冻结首列与操作列，状态用 StatusBadge。
- [ ] 无字段权限角色：成本/底价/毛利显示 `¥••••`，表格不错位。
- [ ] 四态可达；金额全部 MoneyText、无手写格式化。
- [ ] 已发生业务的 Product 无物理删除入口（仅停用/归档）。

---

# 页面二：渠道报价管理页

## 2.1 页面目标
记录并实时查看各渠道/达人/客户/活动当前有效报价与历史报价，标记低于底价风险，新报价自动覆盖旧报价，预留报价单关联。

## 2.2 用户心智
- **销售/电商经理（录入者）**："这个达人/渠道我现在报多少、给了什么优惠、佣金怎么算；改价别把历史弄乱。"
- **销售助理**："哪些报价低于底价要预警、对账时当时报的是多少。"
- **总监**："当前全渠道有效报价一览，有没有破价风险。"
- 共同心智：**默认只看'当前有效报价'**，需要时切'历史'；破价行要一眼可见。

## 2.3 页面信息架构
```text
AppShell
└─ Content
   ├─ PageHeader [标题 渠道报价管理] [主操作 新增报价] [次操作 导出▾]
   ├─ KPI 区 (4 卡)
   ├─ ViewSwitch [当前生效报价 | 历史报价]  (segmented)
   ├─ FilterBar (渠道/达人客户/活动/SU/是否低于底价/生效时间/状态)
   ├─ DataTable (主表)
   └─ DetailDrawer (报价详情 + VersionTimeline)
```

## 2.4 组件组合方式
`PageHeader` + 4×`KpiCard` + 分段切换(当前/历史) + `FilterBar` + `DataTable`(standard) + `DetailDrawer`(含`VersionTimeline`) + `ConfirmDialog`(作废) + `MoneyText`/`PercentText`/`StatusBadge`/`DateText`。

## 2.5 KPI 区域（4 卡）
| 卡 | 字段 | 状态 |
|---|---|---|
| 当前生效报价数 | active_quote_count | normal |
| 低于底价报价数 | below_floor_count | danger（>0 红） |
| 本月新增报价 | new_quote_count | normal |
| 覆盖渠道数 | channel_count | normal |

## 2.6 主表格字段
| 列 | key | 类型 | 对齐/冻结 |
|---|---|---|---|
| 渠道 | channel | text | 冻结左 |
| 达人/客户 | counterparty | text | — |
| 活动 | campaign | text | — |
| Sales Unit | sales_unit_id | text | — |
| 报价金额 | quote_price | money | 右 |
| 优惠 | discount_summary | text | — |
| 佣金模式 | commission_model | text | — |
| vs 底价 | vs_floor_pct | percent | 右（<0 danger） |
| 状态 | status | status | — |
| 生效区间 | effective_range | date(range) | — |
| 操作 | — | 按钮(详情) | 冻结右 |

行级：`rowStatus = below_floor ? 'danger' : 'active'`（左 3px 状态条）。

## 2.7 详情抽屉结构
```text
DetailDrawer (width lg)
├─ Header: 报价编号 Q-… + StatusBadge(已生效/低于底价) + 关闭
├─ Section 报价主体: 渠道 · 达人/客户 · 活动 · Sales Unit
├─ Section 当前报价: 报价金额(MoneyText) · 优惠方式&值 · 生效区间(DateText)
├─ Section 佣金模式: model + 费率/阶梯/固定费摘要 (→达人佣金规则页)
├─ Section 风险: vs 底价(PercentText) + 低于底价警示条(danger) + [未来:发起审批](预埋,禁用)
├─ Section 历史: VersionTimeline(报价版本, 新覆盖旧, 倒序)
└─ Footer: [作废](danger, perm=quote.void) · [关联报价单](预埋,禁用)
```

## 2.8 状态设计
- 报价状态：已生效=active；已失效=archived；低于底价=danger（叠加，优先显示）；待生效=pending。
- vs 底价：≥0 中性；<0 用 `value.money.negative`/danger + ↓。
- 视图切换：当前=只显 effective_to=null 的生效报价；历史=全量含失效。
- 无字段权限：报价金额/底价对比脱敏。

## 2.9 权限差异
| 角色 | 操作 |
|---|---|
| 销售/电商经理/市场经理/销售助理 | 在授权渠道范围内新增/作废报价 |
| 零售总监 | 全量查看 + 作废 |
| 高层查看者 | 只读 + Excel 导出，无新增/作废 |
| 无字段权限 | 报价金额、vs底价 脱敏 |

## 2.10 交互流程
**新增报价（自动覆盖旧报价）**：
```text
[新增报价] → 抽屉表单(渠道/达人客户/活动/SU/金额/优惠/佣金模式/生效时间)
→ 校验: quote_price < 命中底价? → 标 below_floor=true (danger 警示, 不阻断, 预留审批)
→ 保存 → 同主体(渠道,达人/客户,活动,SU)上一条生效报价 effective_to=now, status=已失效
→ 新报价 status=已生效, 写 channel_quote_versions + 日志
→ 表刷新, VersionTimeline 新增节点置顶
```
作废：`ConfirmDialog` → status=已作废（非物理删除），历史销售不重算。

## 2.11 Backend Seed Data 示例
```json
{
  "kpi": { "active_quote_count": 142, "below_floor_count": 3, "new_quote_count": 28, "channel_count": 7 },
  "quotes": [
    { "id": "Q-2026-0481", "channel": "抖音", "counterparty": "达人@小美评测", "campaign": "618预热",
      "sales_unit_id": "SU-001", "quote_price": 69.00, "discount_summary": "满2件减10",
      "commission_model": "固定费用+CPS", "floor_price": 79.00, "vs_floor_pct": -12.7,
      "below_floor": true, "status": "已生效", "effective_from": "2026-05-20", "effective_to": null },
    { "id": "Q-2026-0455", "channel": "天猫", "counterparty": "天猫旗舰店", "campaign": "日常",
      "sales_unit_id": "SU-001", "quote_price": 99.00, "discount_summary": "—",
      "commission_model": "平台托管佣金", "floor_price": 79.00, "vs_floor_pct": 25.3,
      "below_floor": false, "status": "已生效", "effective_from": "2026-04-01", "effective_to": null },
    { "id": "Q-2026-0399", "channel": "抖音", "counterparty": "达人@小美评测", "campaign": "日常",
      "sales_unit_id": "SU-001", "quote_price": 89.00, "discount_summary": "—",
      "commission_model": "CPS比例佣金", "floor_price": 79.00, "vs_floor_pct": 12.7,
      "below_floor": false, "status": "已失效", "effective_from": "2026-03-01", "effective_to": "2026-05-19" }
  ],
  "version_timeline": [
    { "version_no": "v3", "quote_price": 69.00, "status": "已生效", "effective_from": "2026-05-20",
      "effective_to": null, "created_by": "U-SALES-04", "change_reason": "618 达人专属价" },
    { "version_no": "v2", "quote_price": 89.00, "status": "已失效", "effective_from": "2026-03-01",
      "effective_to": "2026-05-19", "created_by": "U-SALES-04", "change_reason": "常规合作" }
  ]
}
```

## 2.12 Codex 实现步骤
1. 路由 `features/sales-ops/ChannelQuotePage.tsx`（销售运营中心）。
2. `PageHeader` 主操作"新增报价"(perm `quote.create`)；导出受 `export.excel`。
3. 4× `KpiCard`，below_floor_count>0 时 status=danger。
4. 视图分段（当前/历史）切换查询参数 `view=active|all`。
5. `FilterBar`（含 below_floor 布尔筛选、生效时间 dateRange）。
6. `DataTable`：列定义含 type=money/percent/status，`rowStatus` 标 danger，frozenLeft/Right=1。
7. 行点击开 `DetailDrawer` + `VersionTimeline`；作废走 `ConfirmDialog`。
8. backend seed：唯一键 `(channel,counterparty,campaign,sales_unit_id)`；新增报价时将旧生效记录置失效。

## 2.13 验收标准
- [ ] 默认只显当前有效报价；可一键切历史。
- [ ] 低于底价行有红色状态条 + danger Badge + ↓ vs底价。
- [ ] 新增报价后同主体旧报价自动失效，VersionTimeline 体现覆盖。
- [ ] 作废为状态变更，无物理删除；历史不重算。
- [ ] vs底价/报价金额对无字段权限角色脱敏。
- [ ] 唯一键约束生效（同主体同时段不重复有效报价）。
- [ ] 四态可达；金额/百分比/日期全用值原子。

---

# 页面三：利润与费用看板

## 3.1 页面目标
把"销售额 → 渠道贡献利润"的完整利润链路一屏讲清，支持按渠道/达人/SU/人员多维下钻；明确标注"经营估算 ≠ 财务净利润"。

## 3.2 用户心智
- **总监/高层**："这段时间到底赚没赚、钱漏在哪一环（退款？快递？投流？佣金？）。"
- **销售助理/财务**："各项费用对不对、能不能下钻到具体达人/SU 核对、能不能导出。"
- 共同心智：**先看瀑布找漏点，再下钻明细核对**；贡献利润不是财务净利润。

## 3.3 页面信息架构
```text
AppShell
└─ Content
   ├─ PageHeader [标题 利润与费用看板] [口径标签: 渠道贡献利润为经营估算 ≠ 财务净利润] [导出▾]
   ├─ KPI 区 (6 卡: 销售额/退款/净销售额/商品毛利/履约后利润/渠道贡献利润+利润率)
   ├─ ProfitWaterfall (核心, 全宽, 可切 金额/占比)
   ├─ FilterBar (时间/渠道/达人/SU/归属人员/产品分类)
   └─ DataTable (按维度费用-利润明细) → 行下钻 DetailDrawer
```

## 3.4 组件组合方式
`PageHeader`(含 caliperNote 标签) + 6×`KpiCard` + `ProfitWaterfall`(business component) + `FilterBar` + `DataTable`(compact, 多数值列) + `DetailDrawer`(维度下钻: 子瀑布 + 费用账本) + `MoneyText`/`PercentText`。

## 3.5 KPI 区域（6 卡）
| 卡 | 字段 | format | 状态 |
|---|---|---|---|
| 销售额 | gross_sales | money | normal |
| 退款 | refunds | money(负色) | warning if 占比高 |
| 净销售额 | net_sales | money | normal |
| 商品毛利 | gross_profit | money+毛利率% | danger if <0 |
| 履约后利润 | post_fulfillment_profit | money | — |
| 渠道贡献利润 | channel_profit | money + 利润率% trend | danger if <0 |

## 3.6 主表格字段（按维度明细）
非数字列居中；数值列右对齐、等宽、MoneyText：
| 列 | key |
|---|---|
| 维度对象（渠道/达人/SU/人员） | dimension |
| 净销售额 | net_sales |
| BOM 成本 | bom_cost |
| 商品毛利 | gross_profit |
| 快递成本 | express_cost |
| 履约后利润 | post_fulfillment_profit |
| 平台佣金 | platform_commission |
| 达人佣金 | influencer_commission |
| 投流费用 | ad_spend |
| 销售提成 | sales_commission |
| 渠道贡献利润 | channel_profit |
| 利润率 | profit_margin(percent) |

冻结：维度列(左) + 渠道贡献利润&利润率(右)。

## 3.7 详情抽屉结构（维度下钻）
```text
DetailDrawer (width lg)
├─ Header: 维度对象名(如 抖音/达人@小美) + 关闭
├─ Mini ProfitWaterfall (该对象口径)
├─ Section 费用账本明细: expense_ledger 列表(类型/金额/关联对象/月份)
└─ Footer: [导出此维度](perm=export.excel) · [打开对象详情]
```

## 3.8 状态设计
- 扣减段（退款/各费用）= `value.money.negative` 红；小计段（净销售额/各级利润）= waterfall.subtotal 深蓝灰；起止 total=蓝。
- 利润为负：对应 KPI/瀑布结果段 danger。
- 月结锁定：选中已锁账月份 → 读 `profit_snapshots` 快照值，看板挂 `locked` 标记，数值不可变。
- 口径标签常驻 PageHeader（MUST）。

## 3.9 权限差异
| 角色 | 可见 |
|---|---|
| 零售总监 | 全量 + 导出 |
| 财务 | 查看 + 抽查关键金额 |
| 销售助理 | 查看 + 下钻核对（视字段权限） |
| 高层查看者 | 全只读 + Excel 导出 |
| 无字段权限 | 成本/利润/提成列脱敏 `¥••••`，瀑布对应段脱敏 |

## 3.10 交互流程
```text
进入 → 默认本月全渠道 → 看 ProfitWaterfall 找最大漏点
→ FilterBar 选渠道=抖音 → KPI+瀑布+表联动刷新
→ 点瀑布"达人佣金"段 或 点表中某达人行 → DetailDrawer(子瀑布+费用明细)
→ [导出] → 受 export.excel 权限 → 写 export_logs
切金额/占比模式 → 瀑布与表数值切换
选历史已锁月 → 读快照 + locked 标记
```

## 3.11 Backend Seed Data 示例
```json
{
  "caliper_note": "渠道贡献利润为经营估算，≠ 财务净利润",
  "period": "2026-05", "locked": false,
  "kpi": {
    "gross_sales": 2480000.00, "refunds": -186000.00, "net_sales": 2294000.00,
    "gross_profit": 1032300.00, "gross_margin": 45.0,
    "post_fulfillment_profit": 938300.00,
    "channel_profit": 612740.00, "profit_margin": 26.7, "profit_trend": 3.2
  },
  "waterfall": [
    { "key": "gross_sales", "label": "销售额", "type": "total", "value": 2480000 },
    { "key": "refunds", "label": "退款", "type": "decrease", "value": -186000 },
    { "key": "net_sales", "label": "净销售额", "type": "subtotal", "value": 2294000 },
    { "key": "bom_cost", "label": "BOM成本", "type": "decrease", "value": -1261700 },
    { "key": "gross_profit", "label": "商品毛利", "type": "subtotal", "value": 1032300 },
    { "key": "express", "label": "快递成本", "type": "decrease", "value": -94000 },
    { "key": "post_fulfillment", "label": "履约后利润", "type": "subtotal", "value": 938300 },
    { "key": "platform_commission", "label": "平台佣金", "type": "decrease", "value": -114700 },
    { "key": "influencer_commission", "label": "达人佣金", "type": "decrease", "value": -98600 },
    { "key": "ad_spend", "label": "投流费用", "type": "decrease", "value": -76400 },
    { "key": "sales_commission", "label": "销售提成", "type": "decrease", "value": -35860 },
    { "key": "channel_profit", "label": "渠道贡献利润", "type": "subtotal", "value": 612740 }
  ],
  "by_channel": [
    { "dimension": "抖音", "net_sales": 1180000, "bom_cost": -649000, "gross_profit": 531000,
      "express_cost": -52000, "post_fulfillment_profit": 479000, "platform_commission": -59000,
      "influencer_commission": -88600, "ad_spend": -61000, "sales_commission": -18900,
      "channel_profit": 251500, "profit_margin": 21.3 },
    { "dimension": "天猫", "net_sales": 814000, "bom_cost": -447700, "gross_profit": 366300,
      "express_cost": -28000, "post_fulfillment_profit": 338300, "platform_commission": -40700,
      "influencer_commission": -6000, "ad_spend": -12400, "sales_commission": -12200,
      "channel_profit": 267000, "profit_margin": 32.8 },
    { "dimension": "线下", "net_sales": 300000, "bom_cost": -165000, "gross_profit": 135000,
      "express_cost": -14000, "post_fulfillment_profit": 121000, "platform_commission": -15000,
      "influencer_commission": -4000, "ad_spend": -3000, "sales_commission": -4760,
      "channel_profit": 94240, "profit_margin": 31.4 }
  ]
}
```

## 3.12 Codex 实现步骤
1. 路由 `features/profit/ProfitDashboardPage.tsx`（成本与利润中心）。
2. `PageHeader` 注入 `caliperNote` 标签（常量，MUST 渲染）；导出受 `export.excel`。
3. 6× `KpiCard`（退款/负利润用负色与 danger）。
4. `ProfitWaterfall`：传 `steps=waterfall`、`mode` 切金额/占比、`onStepClick` 下钻。
5. `FilterBar`（时间默认本月；渠道/达人/SU/人员/分类多选）→ 联动 KPI/瀑布/表查询。
6. `DataTable`（compact，多数值列，冻结维度列+贡献利润列）；行/段点击开 `DetailDrawer`（mini ProfitWaterfall + expense_ledger）。
7. backend seed：`backend seed/handlers/profit.ts`；锁定月份返回 `locked:true` + 快照值；无字段权限脱敏成本/利润列。
8. 导出写 `export_logs`，受权限。

## 3.13 验收标准
- [ ] 口径标签"≠ 财务净利润"在 PageHeader 常驻可见。
- [ ] ProfitWaterfall 12 段顺序正确，扣减段红、小计深蓝灰，每段标绝对值+占销售额%。
- [ ] KPI 与瀑布与明细表三者数值一致且随筛选联动。
- [ ] 点瀑布段/表行可下钻到维度子瀑布 + 费用明细。
- [ ] 选已锁月读快照 + locked 标记，不可改。
- [ ] 无字段权限：成本/利润/提成脱敏，瀑布对应段脱敏，布局不塌。
- [ ] 导出受权限并写 export_logs；四态可达；全部金额走 MoneyText。

---

## 附：3 页共享落地约定
1. 三页全部在 `AppShell` 内，复用 `PageHeader` / `KpiCard` / `DataTable` / `DetailDrawer` / `FilterBar` / 值原子。
2. 所有"当前/历史""版本""快照"语义跨页一致（参 `01-design-contract.md` §8/§11/§12）。
3. backend seed 用同一套 seed（Product P-10293 → SU-001 → 抖音报价 Q-2026-0481 → 利润抖音维度），保证三页可真实联动跳转。
4. 验收统一红线：无裸值、无手写格式化、四态可达、权限脱敏不塌、月结锁定只读。
