# 全局设计规范排查与收紧报告（2026-08-07）

> 范围：`frontend/src/features`、`frontend/src/business-components`、`frontend/src/app` 全部生产代码；契约扫描器 `scripts/verify-ui-contract.mjs`；页面级 user journey 代码走查（按 Page Pattern 覆盖全部已发布与预览路由）。
> 触发：销售趋势筛选区布局投诉（按钮拉伸、留白、高度不齐）后的全局普查。

## 一、结论摘要

设计系统基座（tokens、primitives、DataTable/FilterBar、overlay 基础设施）整体健康：无硬编码圆角、无原生日期控件、无深层 `@ds/*` 导入、无页面私有弹层/业务表格。问题集中在**页面/业务组件层的 CSS 越界与个别页面的状态缺口**，已全部修复或记录。

## 二、已修复问题（随本次提交上线）

### P0 视觉/主题一致性

| # | 问题 | 位置 | 修复 |
|---|---|---|---|
| 1 | 地域地图整套硬编码青色（无暗色适配）、引用未声明的 `--ds-color-*` 变量、12px 字号、180ms 硬编码过渡 | `business-components/RegionMap/*` | 新增 `--chart-map-*` 序列色 tokens（明暗双主题，暗色为暗→亮方向），`fillFor()` 改为返回 `var()`；字号/过渡全部 token 化 |
| 2 | 地域排行条形图硬编码 `#0891b2/#0e7490` + `180ms ease` | `OutboundPages.css:1077` | 改用 `--chart-map-3/4` 与 `--motion-*` |
| 3 | 7 个页面用 `body:has(...)` 改写 `.ds-app-shell/.ds-sidebar/.ds-app-content`（共 31 条），且页面版 `grid-template-rows: auto 1fr` 会让主内容失去高度约束、被壳层 `overflow:hidden` 裁切 | OutboundPages / ProductDetailPage / ProfitDashboard / ChannelQuote / SalesDashboard / SalesDataImport / SalesOwnerRules | 全部删除。壳层在 ≤720px 已全局处理（隐藏侧栏、单列、`1fr` 行高、内容内边距），页面重复声明反而更差；少数页面级规则改用页面类作用域 |
| 4 | `z-index: var(--z-tooltip, 1400)` 字面量兜底；`z-index: 12` 字面量 | `ProductDetailPage.css:1425/785` | 去掉字面量兜底；12 → `var(--z-raised)`（局部层叠最高为 5，10 足够） |
| 5 | 硬编码 px 字号 10px/11px/12px（10px 低于可读性阈值） | ProductDetailPage / CorePages / RegionMap | 统一 `--font-size-2xs/xs`；顺手把 `font-weight: 500` 字面量 token 化 |
| 6 | `.ds-quantity-stepper` 裸 DS 前缀类全局生效（`ds-` 命名空间被业务组件占用） | `SalesUnitFormControls/*` | 改名 `sales-unit-form-controls__quantity-stepper`，内部 `<input>` 改用 DS `Input`；3 处测试同步 |

### P1 筛选区/工具条（用户最初投诉的同类问题）

| # | 问题 | 位置 | 修复 |
|---|---|---|---|
| 7 | 销售异常筛选区 `auto-fit + 1fr` 把「查询/清空」按钮拉成整列宽；无类 `<input>` 与 Select 高度不齐；页面私有重写的 input/select 样式 | `SalesExceptionPage.tsx/.css` | 改 flex-wrap 工具条（字段 160–200px 弹性带、按钮组 hug 内容、底对齐）；`Input`/`Button` 组件替换原生元素；删除私有控件样式 |
| 8 | 退款工作台 8 处裸 `<button className="ds-button">`（表格操作/查询/分页/历史记录动作），无法呈现 loading | `RefundWorkbenchPage.tsx` | 全部换 DS `Button` |
| 9 | 审计日志筛选 6 列在 900–1280px 之间被压到 128px | `SystemAuditLogsPage.css` | 增加 1280px 中间断点（3 列） |

### P1 user journey 状态缺口

| # | 问题 | 位置 | 修复 |
|---|---|---|---|
| 10 | 准备状态加载失败的 ErrorState 无重试，导入工作流死路 | `SalesDataImportPage.tsx:260` | 加 `reloadToken` + `onRetry` |
| 11 | 无店铺列表权限时渲染假空表（而非 NoPermissionState） | `CorePages.tsx` PlatformBrandPage | 权限分支渲染 `NoPermissionState` |
| 12 | 主题/信息密度用页面私有分段按钮（契约明列待替换） | `CorePages.tsx` MyAccountPage | 换 `SegmentedControl`，删除 ~50 行私有样式 |
| 13 | 库存「检查数据/确认导入」异步按钮无 loading，可重复提交 | `CorePages.tsx:2599/2602` | 加 `inventorySubmitting` 状态 + `loading/loadingLabel` |
| 14 | 抽屉「重新计算」用换文案+disabled 代替 loading | `SalesExceptionPage.tsx:183` | 改用 footer action `loading` |
| 15 | 多个空态只有标题没有引导 | 审计日志 x2 / 退款工作台 / 导入冲突页 | 补下一步指引文案（文案经 business-language 测试校验） |

## 三、规范收紧（UI_SYSTEM_CONTRACT.md + 扫描器）

契约新增「色彩、字级、动效与层级同样是结构性的」一节与「壳层布局所有权绝对」「筛选工具条组合而非拉伸」两节，废弃模式表新增 4 行，验收清单新增 4 条。

`scripts/verify-ui-contract.mjs` 新增 6 条扫描规则（features + business-components 生效，含测试用例）：

| 规则 | 内容 |
|---|---|
| `feature-hardcoded-color` | 颜色属性禁止 #hex/rgb()/hsl() 字面量 |
| `feature-raw-font-size` | `font-size` 禁止 px 字面量 |
| `feature-motion-literal` | transition/animation 禁止硬编码时长/缓动（reduced-motion 块豁免） |
| `feature-z-index-scale` | z-index ≥10 字面量与 var() 字面量兜底禁止（个位数局部层叠豁免） |
| `feature-shell-layout-override` | 禁止选择 `.ds-app-shell/.ds-sidebar/.ds-app-content` |
| `feature-unscoped-design-system-class` | 禁止根级裸 `.ds-*` 选择器；`ds-` 为 DS 命名空间 |

## 四、记录在案、未本次修复（建议后续专项）

1. **绩效提成页 / 月结页四张表硬编码空数组**（`CorePages.tsx:162-171` 喂给 released 路由）：属 API 接线问题而非 UI 问题；save 缺月结锁前置判断（后端 409 仍是权威）。建议产品确认后接线或降为 preview。
2. **库存快照/仓库加载无 LoadingState/ErrorState**（`CorePages.tsx:2030-2057`）：首屏会闪现假空表，需要异步流重构。
3. **销售归属页反馈 tone 靠 `message.includes('失败')` 猜测**（`SalesAttributionPage.tsx:142`）：需要 API 返回结构化结果。
4. **死代码页面**：`PlatformConnectorsPage`（路由已指向 PausedIntegrationPage）、`SalesDashboardPage`、`SalesOwnerRulesPage` 未挂路由但打进 bundle。建议确认后删除或接线。
5. **~95 条宽后代选择器设色**（如 `.page__header h2 { color }`）：多数用 token 值，风险是选择器脆弱而非主题错误。契约已写明「新增禁止」，存量随页面改动逐步收敛，未纳入扫描器硬失败。
6. **33 处视口 @media 分布在 14 个文件、断点各异**（720/760/800/900/960/1080/1120/1180/1280）：建议后续将容器查询（参考趋势面板 `container-type: inline-size`）作为面板级首选，视口断点收敛到少数标准值。
7. **更多空态可补引导 action**（OutboundDashboardPage、ChannelQuotePage 等）：需产品措辞确认。

## 五、校验

- 架构扫描、`verify-ui-contract`（含 6 条新规则、15 个测试）、前端 typecheck/test/build/lint、npm audit 全绿。
- 后端未改动。

## 六、补充修复（同日追加）：柱状图数据标签遮挡

- 销售趋势在按日粒度（30+ 根柱）下，堆叠柱顶的总计标签（如 ¥16,891.67）比柱距宽，相邻标签互相遮挡。
- 修复（v2，取代首版稀疏方案）：柱距不足时标签**竖排 -90° 全量显示**——每根柱都保留标签，竖排 12px 字高在窄槽位内互不接触；图表上边距按最长标签动态加高防裁切（`VerticalTrendTotalLabel` 自定义 LabelList content）。柱距充足时保持横向全显示。`trendTotalLabelStep` 负责横/竖判定（容器实测宽度 via ResizeObserver vs 最长标签样本）。
- 实测：6 柱横排全显示无旋转；31 柱竖排全显示 31 个标签且全部带 rotate(-90)（回归测试 `trendLabelCollision.test.tsx` 锁定 recharts content 契约）。
- 同类排查结论：全仓仅销售趋势使用 recharts LabelList；利润瀑布为固定步数自定义组件无此风险；X 轴刻度由 recharts 自动间抽不重叠。
- 契约补充：图表数值标签不得碰撞、不得遮挡其他元素——每个类目都必须保留标签，槽位过窄时竖排并加高上边距，极端密度交给 tooltip（UI_SYSTEM_CONTRACT.md 对齐一节）。
