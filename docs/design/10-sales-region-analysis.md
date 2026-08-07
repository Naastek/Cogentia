---
title: "销售地域分析页面规格与数据契约"
version: "1.0-proposed"
date: "2026-08-06"
status: "产品方向已确认，待实现"
scope: "销售运营中心 / 销量数据 / 出库导入 / 地域分析"
---

# 销售地域分析页面规格与数据契约

## 0. 决策摘要

销售地域分析是现有 `/sales/volume` 工作区的一个统计维度，不新增侧栏页面，不建立第二套销售事实。

- 数量继续来自已确认且活动的仓库出库记录；地域只负责解释这些销量发生在哪里。
- 销售金额继续使用当前销售数据工作区的最新有效导入金额口径，并服从既有金额查看权限。
- 地域优先从同一出库文件映射的收货地区/地域列识别；没有这类列时才使用可用的收货地址，或按店铺与规范订单号关联已导入的平台订单地址。
- 系统默认安装一份版本化的中国省、市、区县行政区划数据，日常导入不得依赖外部网络。
- 地址无法完整识别不阻断销量导入，但必须进入部分匹配、待确认、未识别或境外/其他状态，不能静默丢弃。
- 地图、排行、明细和未识别数量使用同一个服务端投影；任一层级的已识别数量加未识别数量必须与当前销售事实总量相等。
- 历史记录只有在受保护的原始导入证据中确实存在收货地址时才允许重新识别；不得根据仓库、店铺或客户名称猜测地域。

本文只定义产品、交互、数据和安全契约。运行时 HTTP、权限、迁移与测试仍以代码和测试为最终事实。

## 1. 用户目标与角色

### 1.1 核心用户目标

用户需要完成四件事：

1. 导入销售数据时确认收货地区/地域列是否被正确映射。
2. 看清当前筛选范围的地域覆盖率以及未识别规模。
3. 从全国下钻到省、市、区县，比较销量、销售金额和订单数。
4. 修正有歧义的地址，同时保留原始证据与修正记录。

### 1.2 角色与能力

| 能力 | 建议沿用的权限边界 | 可见内容 |
|---|---|---|
| 查看聚合地域分析 | `/sales/volume` 当前有效查看权限 | 行政区划名称、聚合销量、获准时的聚合金额、订单数、覆盖率 |
| 查看金额 | 当前销售金额敏感字段权限 | 金额指标、金额排行、金额表格列 |
| 检查并确认导入 | `outbound.import`、`salesData.import` 或现有等价管理权限 | 字段映射、地址匹配摘要、脱敏原始地址、确认结果 |
| 修正地域匹配 | 与导入管理相同的后端写权限 | 待确认记录、三级地域选择、修正原因 |
| 更新行政区划版本 | 系统管理的显式管理权限 | 数据源版本、变更摘要、更新动作，不含订单地址 |

聚合查看权限不得自动获得详细收货地址。后端必须在返回前完成地址脱敏和金额字段裁剪，前端隐藏不是安全边界。

## 2. 事实口径与地域归属

### 2.1 销售事实不变

地域分析不得改变当前销售数据工作区的业务事实：

- `warehouse_outbound_lines.status = 'active'` 的数量参与销量汇总。
- 月度全量导入只保留最后一次确认批次的逐行事实；兼容流程中被覆盖为 `superseded` 的记录不参与任何地域汇总。
- 零数量记录保留为导入证据，但不进入地图、排行、KPI 或明细。
- 金额继续使用当前有效的金额快照、包裹归属和重复处理结果；地域模块不得重新计算金额归属。
- 地域匹配失败时，销量和已经有效的销售金额仍然保留，只进入未识别分组。

### 2.2 地域来源优先级

每条活动出库事实按以下顺序寻找收货地域：

1. 同一导入文件明确映射的省、市、区县拆分字段。
2. 同一导入文件明确映射的收货地区/地域组合字段。
3. 同一导入文件明确映射且确有可用值的完整收货地址。
4. 通过平台、店铺和规范订单号唯一关联的平台订单地址。
5. 无可验证地域，进入 `missing`。

禁止使用仓库所在地、店铺所在地、销售负责人、客户简称或文件名推断收货地域。

### 2.3 订单身份

地域是订单级属性，销量是出库行级事实。同一订单有多个货品行时：

- 每条活动出库行继承同一份地域快照。
- 销量按全部有效行求和。
- 销售金额沿用既有行级或包裹级金额归属，不能因地域继承而重复计入。
- 订单数按 `platform + shop_id + normalized_order_no` 去重；平台缺失时使用稳定的来源类型、店铺和规范订单号组合。
- 同一订单跨仓拆分仍计为一个订单，但各出库行数量都保留。

后端必须生成稳定的 `orderIdentityKey`，不得由前端拼接或仅按原始订单号去重。

## 3. 中国行政区划主数据

### 3.1 默认能力

系统首次启用地域能力时默认具备全国省级、地级和区县级行政区划，不要求业务用户先配置。行政区划数据包括：

- 行政代码 `code`。
- 父级代码 `parentCode`。
- 层级 `province | prefecture | county`。
- 规范名称、简称和可验证别名。
- 生效日期、失效日期与状态。
- 数据集版本、来源说明与导入校验摘要。

地图边界数据与行政区划名称数据必须使用同一版本或明确兼容关系，并以行政代码连接，不得按展示名称临时拼接。

### 3.2 版本与更新

- 行政区划版本是只增不改的快照；更新时新增版本，不覆盖旧版本。
- 新导入默认使用当前活动版本，并把版本号写入地域匹配快照。
- 每个仓库月份当前保留的订单继续使用确认时的代码、名称和版本；行政区划版本更新不得静默重算既有月度快照。
- 更新前必须校验代码唯一性、父子完整性、层级合法性、地图要素覆盖和重复别名。
- 更新失败不得切换活动版本；既有导入与看板继续使用上一个有效版本。
- 不允许在普通页面触发外部实时查询；数据集更新是独立、显式、可审计的管理员操作。

### 3.3 特殊行政区处理

匹配器必须理解直辖市、自治区、自治州、市辖区、旗以及同名区县的父子关系：

- 直辖市允许地址省、市语义指向同一个省级行政区，但输出仍保持统一层级结构。
- 自治区简称只能在层级和父级上下文确定后采用。
- 只有区县名称且存在多个候选时不得自动选择。
- 港澳台和境外地址按照数据集覆盖范围输出确定地域或 `overseas_or_other`，不得错误映射到相似的内地名称。

## 4. 导入字段与操作流程

### 4.1 字段映射

现有工作簿映射增加以下可选字段：

| 字段键 | 页面标签 | 用途 |
|---|---|---|
| `shippingAddress` | 收货地域（省/市/区） | 推荐入口；优先映射收货地区/地域组合列，没有时才映射可用的完整地址 |
| `shippingProvince` | 收货省份 | 文件已拆分地域时使用 |
| `shippingCity` | 收货城市 | 文件已拆分地域时使用 |
| `shippingDistrict` | 收货区县 | 文件已拆分地域时使用 |

自动推荐优先识别“收货地区、收货地域”，其次识别“收货地址、收件地址、详细地址、省、城市、市、区县、区”等常见表头，但最终映射必须在预览快照中明确保存。不得读取未映射列作为隐藏输入。

字段选择规则：

- 省、市、区县拆分字段存在时优先作为结构化输入，收货地区/地域组合列作为统一层级输入。
- 没有地区/地域列、但完整地址确有可用值时，才从完整地址执行层级解析。
- 拆分字段与组合地域或完整地址冲突时进入 `ambiguous`，不得静默选择任一方。
- 没有任何地域映射时允许继续检查和导入，但确认前必须提示“本批次地域将归入未识别”。

### 4.2 导入旅程

```text
选择来源、月份、仓库和文件
  → 选择工作簿、表头与业务字段
  → 明确地址字段或明确本次无地址
  → 服务端检查货品、店铺、金额和地域
  → 查看地域覆盖摘要与待确认样例
  → 必要时修正有歧义地域并重新检查
  → 确认导入
  → 返回销量数据并显示该批次地域覆盖结果
```

地域问题默认不是销量导入阻断项。以下情况仍必须阻断确认：

- 地址字段选择了不存在的列。
- 同一文件映射快照已变化但没有重新检查。
- 手工地域代码不存在、已失效或父子关系不合法。
- 行政区划活动版本在预览后发生变化，需要重新检查。

### 4.3 预览摘要

导入预览增加一组“收货地域识别”信息：

| 指标 | 定义 |
|---|---|
| 完整匹配 | 省、市、区县均已确定 |
| 部分匹配 | 只确定到省或城市 |
| 待确认 | 多候选、结构化字段冲突或规则冲突 |
| 未提供地址 | 没有可用来源地址 |
| 无法识别 | 有地址但无法匹配到有效行政区划 |
| 境外/其他 | 明确不是当前中国行政区划匹配范围 |

预览样例表只展示脱敏地址，例如保留省市区和详细地址前后少量字符；不得在通知、审计读取结果或普通错误信息中输出完整地址。

### 4.4 匹配状态

```ts
type RegionMatchStatus =
  | 'exact'
  | 'partial'
  | 'ambiguous'
  | 'missing'
  | 'unmatched'
  | 'overseas_or_other';
```

- `exact`：当前数据集能唯一确定到区县。
- `partial`：唯一确定到省或城市，低层级信息缺失。
- `ambiguous`：存在多个合理候选或来源字段互相冲突。
- `missing`：没有来源地址。
- `unmatched`：存在地址，但无法确定到任何有效省级行政区。
- `overseas_or_other`：明确为当前国内区划范围外地址。

不展示容易制造虚假精确感的百分制置信度。页面使用可解释状态、匹配依据和候选数量。

## 5. 地域分析页面规格

### 5.1 信息架构与 URL

地域分析位于：

```text
销售运营中心 → 销量数据 → 维度统计 → 地域
```

不新增路由定义；状态进入现有 `/sales/volume` query：

```text
?view=dimensions
&dimension=region
&regionLevel=province|prefecture|county
&regionCode=<父级行政代码>
&metric=quantity|amount|orders
&dateFrom=YYYY-MM-DD
&dateTo=YYYY-MM-DD
&warehouseId=...
&shopId=...
&salesUnitId=...
```

- 全国省级视图不传 `regionCode`。
- 城市视图传省级代码，区县视图传地级代码。
- 切换指标、层级或地域不清除日期、仓库、店铺和货品筛选。
- 切换公共筛选后保留当前指标；如果当前地域不再有数据，回到其最近有效父级并给出说明。

### 5.2 页面结构

```text
┌──────────────────────────────────────────────────────────────────┐
│ 销售数据                                                         │
│ [概览] [逐行明细] [维度统计] [待校正]                           │
├──────────────────────────────────────────────────────────────────┤
│ 日期 | 仓库 | 店铺 | 货品 | 粒度                    [清除筛选]  │
├──────────────────────────────────────────────────────────────────┤
│ 维度：[货品] [组成产品] [店铺×货品] [地域]                      │
├──────────────────────────────────────────────────────────────────┤
│ 地域覆盖率 | 已识别订单 | 覆盖地域 | 待确认/未识别              │
├──────────────────────────────────────────────────────────────────┤
│ 全国 > 省 > 市                  指标：[销量] [销售金额] [订单数] │
├───────────────────────────────────┬──────────────────────────────┤
│ 分级色彩地图                      │ 地域贡献 Top 10              │
│                                   │ 数值 + 占比                  │
├───────────────────────────────────┴──────────────────────────────┤
│ 地域明细 DataTable                                             │
└──────────────────────────────────────────────────────────────────┘
```

### 5.3 地域 KPI

| KPI | 定义 |
|---|---|
| 地域覆盖率 | 已至少确定到省级的不同订单数 ÷ 当前范围全部不同订单数 |
| 已识别订单 | `exact + partial` 的不同订单数 |
| 覆盖地域 | 当前层级有正销量的不同地域数量 |
| 待确认/未识别 | `ambiguous + missing + unmatched` 的不同订单数 |

境外/其他单独展示，不混入国内覆盖率分子；页面说明覆盖率为“国内行政区划识别覆盖率”。分母和境外处理必须由接口返回，前端不得自行推算。

### 5.4 地图

- 使用行政代码连接指标与地图要素。
- 默认展示全国省级分级色彩地图，使用单色顺序色阶和清晰数值图例。
- 点击省进入城市，点击城市进入区县；面包屑支持逐级返回。
- 地图悬浮和键盘聚焦显示地域名、当前指标值、占上级比例和订单数。
- 没有数据的地域使用中性底色，不与零值或未加载状态混淆。
- `ambiguous`、`missing`、`unmatched` 不绘制到地图上，在相邻的“待确认/未识别”区域展示。
- 区县地图资源按父级懒加载；加载失败时保留排行和表格，并提供重试，不让整页失效。
- 地图不是唯一信息载体。所有地图数据必须同时出现在排行或明细表中，并支持键盘完成相同下钻。

地图建议由 `business-components` 提供业务组件接口，内部只依赖公共 `@ds` 与选定的地图渲染层；Feature 负责数据查询与 URL 状态，Design System 不依赖销售 Feature 或地图数据文件。

### 5.5 贡献排行

- 默认取当前层级前 10 个地域，按当前指标降序。
- 每行显示地域名称、指标值、占当前父级比例。
- 点击排行项执行与地图相同的下钻或选中行为。
- 指标为销售金额时使用公共金额展示组件；无金额权限时接口不返回金额，页面也不展示金额选项。
- 相同数值使用行政代码作为稳定次级排序，避免刷新后顺序跳动。

### 5.6 地域明细表

建议列：

| 列 | 规则 |
|---|---|
| 地域 | 规范名称，可执行下钻时为明确按钮或链接 |
| 行政代码 | 默认可隐藏，便于导出与核对 |
| 销量 | 当前活动出库行数量合计 |
| 销售金额 | 有权限时展示；沿用有效金额快照 |
| 订单数 | 按稳定订单身份去重 |
| 上级占比 | 当前指标值 ÷ 父级当前指标总值 |
| 匹配订单 | `exact + partial` 订单数 |
| 数据质量 | 完整、部分匹配、存在待确认等摘要 |

表格必须使用公共 `DataTable`、服务端排序和分页，并使用独立的 `preferenceKey`。地图、排行和表格不得分别发出定义不同的汇总查询。

### 5.7 待确认与修正

点击“待确认/未识别”KPI 或提示条打开地域校正工作区：

- 默认按 `ambiguous`、`unmatched`、`missing` 分组。
- 展示来源批次、店铺、订单号、脱敏地址、候选地域、状态和原因。
- 使用项目自有的三个关联 `Select` 选择省、市、区县；不得使用浏览器原生控件。
- 只选择到省或城市时可以保存为人工部分匹配，并明确低层级仍未知。
- 保存需要填写或选择修正原因，后端重新验证代码、父子关系、记录版本和写权限。
- 修正只新增一个匹配版本并切换活动版本，不覆盖原匹配证据。
- 一次修正可以影响同一稳定订单的多个出库行，但响应必须返回影响行数、数量和金额归属是否变化；地域修正本身不得修改数量或金额。

首版不提供“根据当前选择批量覆盖所有相似地址”。后续若增加别名规则，必须单独预览命中范围、排除跨父级同名地址并审计确认。

## 6. 页面状态矩阵

| 状态 | 页面表现 | 可执行动作 |
|---|---|---|
| 首次加载 | 保留页头、Tabs 与公共筛选；地域 KPI、地图和表格显示一致骨架 | 无 |
| 有数据且覆盖完整 | 地图、排行、表格和覆盖率完整展示 | 筛选、切指标、下钻 |
| 有数据但部分未识别 | 保留全部已识别分析，并显示持久质量提示 | 查看未识别；有权限时修正 |
| 全部未识别 | 不显示空白地图结论；说明销量存在但没有可绘制地域 | 查看来源与导入映射 |
| 当前筛选无销售事实 | 标准空状态 | 调整筛选或导入 |
| 地图资源失败 | 排行与表格继续可用；地图区域显示错误与重试 | 重试地图 |
| 地域接口首次失败 | 地域面板 ErrorState | 重试 |
| 后台刷新失败 | 保留上次成功结果并显示非阻断提示 | 重试 |
| 行政区划版本失效 | 禁止新匹配确认；历史分析继续可读 | 管理员恢复有效版本 |
| 无金额权限 | 完全移除金额指标与金额列 | 查看销量和订单数 |
| 无修正权限 | 可查看聚合质量，不返回地址样例和修正入口 | 联系有权限人员 |
| 窄屏 | 地图、排行、表格纵向排列；不产生页面横向滚动 | 正常下钻与筛选 |

所有可滚动表面必须使用 `ds-scrollarea`。交互遵守键盘焦点、减少动态效果、浅深主题和 WCAG AA 对比度要求。

## 7. 数据模型契约

### 7.1 行政区划版本

建议新增加法式表：

```ts
type AdministrativeDivisionVersion = {
  id: string;
  datasetVersion: string;
  sourceLabel: string;
  effectiveFrom: string;
  status: 'staged' | 'active' | 'superseded' | 'failed';
  checksum: string;
  validationSummary: Record<string, number>;
  createdAt: string;
  activatedAt?: string;
};

type AdministrativeDivision = {
  versionId: string;
  code: string;
  parentCode?: string;
  level: 'province' | 'prefecture' | 'county';
  name: string;
  shortName?: string;
  aliases: string[];
  validFrom?: string;
  validTo?: string;
  status: 'active' | 'historical';
};
```

数据库约束必须保证同一版本内行政代码唯一、父级存在、层级只能逐级下降。种子只能补齐缺失的基础版本，不得覆盖已经激活的业务配置。

### 7.2 地域匹配快照

地域匹配使用独立、版本化快照，不把解析结果临时塞进页面响应：

```ts
type SalesRegionSnapshot = {
  id: string;
  orderIdentityKey: string;
  sourceBatchId: string;
  divisionVersionId: string;
  sourceKind: 'split_fields' | 'full_address' | 'platform_order_link' | 'manual';
  sourceAddressFingerprint?: string;
  maskedAddress?: string;
  provinceCode?: string;
  provinceName?: string;
  prefectureCode?: string;
  prefectureName?: string;
  countyCode?: string;
  countyName?: string;
  matchStatus: RegionMatchStatus;
  matchReason: string;
  candidateCount: number;
  versionNo: number;
  status: 'active' | 'superseded';
  createdAt: string;
  createdBy: string;
};
```

- 原始完整地址不复制到分析表或确认批次；预览时完成匹配，确认后只保留省市区代码、状态和数据集版本。
- `maskedAddress` 只用于有权限的校正工作区，不进入聚合接口或审计日志读取结果。
- `sourceAddressFingerprint` 用于识别来源是否变化，不允许反推出原地址。
- 活动出库行通过可空引用关联地域快照；历史无地址记录可以保持空引用。
- 同一订单的新修正创建新版本，并把旧版本标记为 `superseded`，不物理删除。

### 7.3 导入映射快照

既有 `mappingSnapshot.fields` 扩展地域字段，并记录：

```ts
type RegionMappingSnapshot = {
  fields: {
    shippingAddress?: string;
    shippingProvince?: string;
    shippingCity?: string;
    shippingDistrict?: string;
  };
  divisionVersionId: string;
  explicitNoAddress: boolean;
  resultCounts: Record<RegionMatchStatus, number>;
};
```

用户必须明确选择地址字段或明确“本次文件没有收货地址”。系统不得把未选择视为同意忽略。

## 8. 深模块与服务接口

HTTP、导入 Workflow 和前端不应各自实现地址匹配。建议建立 `salesRegion` 深模块：

```ts
matchImportRegions(input: MatchImportRegionsInput): Promise<RegionMatchPreview>;
confirmRegionSnapshots(input: ConfirmRegionSnapshotsInput): Promise<ConfirmedRegionResult>;
readSalesRegionAnalysis(input: SalesRegionAnalysisQuery): Promise<SalesRegionAnalysisProjection>;
listRegionCorrectionItems(input: RegionCorrectionQuery): Promise<RegionCorrectionPage>;
resolveRegionMatch(input: ResolveRegionMatchInput): Promise<ResolvedRegionResult>;
stageAdministrativeDivisionVersion(input: StageDivisionVersionInput): Promise<DivisionValidationResult>;
activateAdministrativeDivisionVersion(input: ActivateDivisionVersionInput): Promise<DivisionVersion>;
```

Repository 只负责参数化数据访问，Workflow 负责预览版本校验、月结边界、写事务与审计；两者都不得依赖 Express。

### 8.1 查询输入

```ts
type SalesRegionAnalysisQuery = {
  dateFrom: string;
  dateTo: string;
  warehouseId?: string;
  shopId?: string;
  salesUnitId?: string;
  level: 'province' | 'prefecture' | 'county';
  parentCode?: string;
  metric: 'quantity' | 'amount' | 'orders';
  sort?: string;
  page?: number;
  size?: number;
};
```

服务端校验：

- 日期有效且 `dateFrom <= dateTo`。
- `level` 与 `parentCode` 关系合法。
- 地级查询的父级必须是省级，区县查询的父级必须是地级。
- 分页和排序字段在允许列表中。
- 金额指标只有在后端确认金额查看权限后才接受或返回。

### 8.2 查询投影

```ts
type SalesRegionAnalysisProjection = {
  scope: {
    level: 'province' | 'prefecture' | 'county';
    parentCode?: string;
    parentName?: string;
    divisionVersionId: string;
  };
  summary: {
    totalQuantity: number;
    totalAmountCents?: number;
    totalOrders: number;
    matchedOrders: number;
    domesticEligibleOrders: number;
    coverageRate: number;
    coveredRegionCount: number;
    exactOrders: number;
    partialOrders: number;
    ambiguousOrders: number;
    missingOrders: number;
    unmatchedOrders: number;
    overseasOrOtherOrders: number;
  };
  regions: Array<{
    code: string;
    name: string;
    level: 'province' | 'prefecture' | 'county';
    hasChildren: boolean;
    quantity: number;
    amountCents?: number;
    orders: number;
    share: number;
    exactOrders: number;
    partialOrders: number;
  }>;
  unknown: {
    quantity: number;
    amountCents?: number;
    orders: number;
  };
  page: {
    total: number;
    page: number;
    size: number;
  };
};
```

接口必须满足：

```text
sum(regions.quantity) + unknown.quantity = 当前范围全部有效销量
sum(regions.amountCents) + unknown.amountCents = 当前范围全部有权可见的有效销售金额
```

订单数在地域组间必须互斥；如果同一稳定订单出现互相冲突的多个活动地域快照，整单进入 `ambiguous`，不得在两个地域重复计数。

### 8.3 HTTP 边界

建议端点：

| 方法 | 路径 | 用途 |
|---|---|---|
| `GET` | `/api/outbound-dashboard/regions` | KPI、地图、排行和表格的统一投影 |
| `GET` | `/api/outbound-dashboard/region-corrections` | 有权限的待确认列表 |
| `PATCH` | `/api/outbound-dashboard/region-corrections/:snapshotId` | 创建人工匹配新版本 |
| `GET` | `/api/administrative-divisions/options` | 三级选择的按父级查询选项 |
| `POST` | `/api/administrative-divisions/versions/stage` | 管理员上传并校验新版本 |
| `POST` | `/api/administrative-divisions/versions/:versionId/activate` | 管理员激活已校验版本 |

接口不得返回完整原始地址、未经授权的金额或其他订单敏感字段。写接口需要后端权限、参数校验、乐观版本校验、事务和审计。

## 9. 写入、月结与审计

### 9.1 导入确认

出库导入确认在一个事务内完成：

1. 锁定批次并验证预览未过期。
2. 验证月份锁、映射快照、行政区划版本和金额规则。
3. 按既有规则 supersede 被覆盖的活动出库行。
4. 写入新的活动出库行与地域匹配快照引用。
5. 确认批次并写审计摘要。

任一步骤失败都不得留下部分活动出库行或部分地域快照。

### 9.2 人工修正

- 地域修正不得修改订单号、销量、金额、仓库、店铺或货品。
- 已锁定月份仍允许修正纯分析地域，前提是它不改变财务或销量事实；后端必须把动作标记为元数据修正并审计。
- 如果产品决定月结后连分析地域也必须冻结，应改为返回 409，不能只在前端禁用。实施前必须通过一条明确产品决策固定该行为。
- 修正事务写入新快照、切换活动引用和审计记录；旧快照只归档，不删除。

### 9.3 审计内容

审计记录可以包含：

- 操作者、时间、订单身份的不可逆摘要。
- 旧/新行政代码和匹配状态。
- 数据集版本、修正原因和影响出库行数。

审计记录不得包含完整收货地址、令牌、金额明细或未经权限控制的客户信息。

## 10. 历史数据与迁移

迁移只允许加法式 schema：新增行政区划版本、行政区划、地域匹配快照和可空关联；不得删除或重写既有订单、出库、金额和导入数据。

### 10.1 月度全量快照保留策略

- 唯一保留粒度是 `warehouse_id + settlement_month` 的最后一次确认上传。
- 新批次必须先完成字段、主数据、金额、月份锁和地域校验；任一失败都不得改变当前有效批次。
- 确认在同一事务中固化新批次、清理该仓库同月旧逐行事实及其重复判定，并把旧批次压缩为不含逐行数据、字段映射、地域明细或地址证据的审计摘要。
- 审计摘要只保留批次、文件名、仓库、月份、期间、有效行数、操作人、确认时间和替换批次标识。
- 替换前必须记录新旧批次全部受影响订单；即使订单未出现在新文件中，也必须触发销售汇总重算。
- 该策略只作用于明确选择月份并二次确认的全量导入，不由 schema 迁移静默清理历史业务数据。

### 10.2 历史地域识别

历史识别分三类：

| 历史证据 | 处理方式 |
|---|---|
| 仍有受保护地址证据 | 允许在默认关闭、先备份的显式任务中预览并生成快照 |
| 可唯一关联的平台订单保留了地址 | 允许预览关联结果；确认后生成来源为 `platform_order_link` 的快照 |
| 没有任何地址证据 | 保持未识别，不推断、不伪造、不要求物理回填 |

历史处理必须先输出：可识别订单数、部分匹配数、歧义数、无地址数、涉及月份和预计影响出库行数。用户确认后才能写入，并在写入后按月份和状态核数。

## 11. 性能与可访问性

- 聚合、排序、分页在 PostgreSQL 完成，不允许前端拉取全部出库行后聚合。
- 为活动地域引用、行政代码、父级代码、订单身份、出库日期和常用筛选建立必要索引。
- 全国省级和单省城市投影应在常规交互预算内返回；区县几何资源按父级懒加载并缓存。
- 后台刷新保留旧结果，不闪回整页骨架。
- 地图区域使用可读标题、图例和状态说明；地域列表提供完整等价操作。
- 色彩不是唯一信号，排行显示数值与占比，焦点状态清晰。
- 地图缩放和过渡遵守 `prefers-reduced-motion`；减少动态效果时不执行非必要动画。
- 375px、768px、1024px、1440px 均不得产生页面级横向滚动。

## 12. 验收标准

### 12.1 导入

- 自动推荐并允许显式映射完整地址或省、市、区县字段。
- 没有地址时必须由用户明确选择“本次文件没有收货地址”。
- 预览准确区分完整、部分、歧义、缺失、无法识别和境外/其他。
- 地域问题不导致销量或有效金额丢失。
- 行政区划版本或映射变化后，旧预览不能直接确认。
- 确认失败不产生部分业务写入。

### 12.2 分析

- 地图、排行、明细与 KPI 使用相同公共筛选和服务端投影。
- 地域数量加未识别数量等于当前销售事实总量。
- 同一订单多行不会重复计算订单数或包裹级金额。
- 点击地图、排行和表格可以执行一致的省、市、区县下钻。
- URL 刷新后恢复视图、地域层级、指标和公共筛选。
- 无金额权限时接口响应和页面都不存在金额值。
- 地图加载失败时排行和表格仍可使用。

### 12.3 修正与安全

- 聚合查看者不能获得完整地址或修正接口能力。
- 人工地域必须通过有效代码和父子关系校验。
- 修正不改变销量、金额或其他业务字段。
- 历史匹配和人工修正均保留版本与审计，不物理删除。
- 审计、错误信息和导出不泄露完整地址。

### 12.4 UI Contract

- 复用公共 `PageHeader`、`Tabs`、`DatePicker`、`SegmentedControl`、`Select`、`DataTable`、`FeedbackNotice`、`LoadingState`、`ErrorState` 和业务数值组件。
- 所有滚动表面使用 `ds-scrollarea`，不出现浏览器原生未统一滚动条。
- 不使用 emoji、手绘占位地图、页面私有 SVG 或新的页面级视觉语言。
- 键盘、焦点返回、浅深主题、减少动态效果和 WCAG AA 对比度通过验收。

## 13. 建议实施顺序

1. 固定行政区划数据源、版本格式、地图几何许可和校验规则。
2. 增加行政区划与地域快照加法式 schema、Repository 和 Matcher 单元测试。
3. 扩展工作簿字段检查、映射快照、导入预览和确认事务。
4. 提供地域统一读投影、权限裁剪和查询回归测试。
5. 在“维度统计”增加地域选项、地图、排行、明细和 URL 下钻。
6. 增加有权限的待确认修正工作区与审计。
7. 设计并预览历史识别任务；未经单独确认不得执行数据写入。
8. 运行 focused tests、`bash scripts/check-all.sh` 与 Compose 配置校验，再进行角色和浏览器验收。

实现应优先完成一条可核对的纵向闭环：一个新导入文件的地址映射、匹配快照、全国省级聚合、未识别对账和地图/表格展示。城市、区县下钻与人工修正建立在该闭环通过后继续扩展。
