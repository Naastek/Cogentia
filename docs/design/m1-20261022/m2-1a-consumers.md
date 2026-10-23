# M2 批次 1a：D02 漂移字段消费者核对

基线：`2f0193c3ce577e208f06d99276d3aa706bce678e`，2026-10-22。范围仅为 `typography.role.pageTitle` 和 `tableDensity.{comfortable,standard,compact}.cellPaddingX` 的消费者调查；本文件记录源码静态证据，不把它当作浏览器计算样式或发布验收。D02 本轮选择“校正 JSON 至实际表现，保留同步 CSS 断言”；本调查不修改运行代码。

Owner：DS 维护负责人（待定，本轮由实现者代记，M2 结束前实名）

Reviewer：实现冻结后另派全新上下文独立评审；本调查作者不是最终评审者。

## 逐项路径与语义（修改前基线）

| 字段 / 层 | 定位与当前值 | 语义、实际消费、边界 |
|---|---|---|
| `typography.role.pageTitle` | `frontend/src/design-system/tokens/tokens.json:221` 和镜像 `docs/design/tokens.json:221` 均为 28px / 700 / 1.2 / sans | JSON 中命名为页面标题的角色值。`tokens.ts:1,15,28` 导入并公开整个 JSON 及其类型；当前仓库生产 TS/TSX 未找到对 `tokens.typography.role.pageTitle`、等价解构或动态键读的调用。它仍是公开数据结构，未来或仓库外使用者可能读取，不能据此声称公共接口没有兼容风险。|
| PageHeader 真实标题 | `frontend/src/design-system/layout/PageHeader/Component.tsx:59,77–80` 输出 `.ds-page-header h1`；`frontend/src/design-system/styles.css:4562–4567` 使用 `--font-size-2xl`、`--font-weight-semibold`、`--line-height-tight`；`tokens.css:154,159,161` 分别为 22px / 600 / 1.2 | 已证实的页面标题渲染链与 JSON 28/700 脱钩。`PageHeader.css` 只补面包屑局部样式，未重定义 h1 字体。`UI_SYSTEM_CONTRACT.md:130–135` 明定 22px semibold。M2 应将 JSON 的 pageTitle 对齐 **22px / 600**，但不能把基础字号 `--font-size-3xl:28px` 或 `--font-weight-bold:700` 全局改掉：它们另供 KPI 等组件使用（如 `styles.css:583–588`、`SummaryPanel.css:39`）。|
| `tableDensity.comfortable.cellPaddingX` | 两份 JSON `:317` 均为 16px；`tokens.css:211` 为 14px | `DataTable` 舒适档横向单元格内边距通过 CSS 走 14px，旧 JSON 16px 未进入该链。|
| `tableDensity.standard.cellPaddingX` | 两份 JSON `:323` 均为 16px；`tokens.css:215` 为 10px | `DataTable` 默认/standard 档走 10px；`foundation.test.tsx:2599` 硬断言此 CSS 声明。JSON 直接生成 16px 会改变横向密度并使此断言失败，应保留断言。|
| `tableDensity.compact.cellPaddingX` | 两份 JSON `:329` 均为 12px；`tokens.css:219` 为 8px | `DataTable` compact 档走 8px，旧 JSON 12px 未进入该链。|
| DataTable 档位到单元格 | `DataTable/types.ts:275` 的 `density?: TableDensity \| 'default'`；`tokens.ts:13` 定义三档类型；`DataTable/Component.tsx:1073,2337` 默认 standard，并拼出 `.ds-table-density-${density}`；`styles.css:1528–1547` 把每档 CSS 变量赋给 `--table-cell-padding-x`；`styles.css:1019–1025` 对 th/td 消费；`DataTable/DataTable.css:87–95` 的拖动预览同样消费 | 这是已证实的运行时 CSS 消费链。`'default'` 与 standard 共用映射。`tokens.css:502–513` 的根节点 `data-density` 仅覆盖 standard 的行高和纵向内边距，未覆盖横向值；`styles.css:4969–4974` 的触摸媒体规则也只覆盖行高/纵向内边距。故这两种状态不会把 14/10/8 换回旧 JSON 值。|

## 公共入口、测试与别名

- `frontend/src/design-system/tokens/tokens.ts:1,13,15,28` 是 JSON 唯一生产 TS 导入点，`tokens/index.ts:1` 与 `design-system/index.ts:11` 逐级 `export *`，`frontend/tsconfig.app.json:24–25` 把 `@ds` 指向根入口。因此 JSON 虽未被目前页面代码直接读取，`tokens` 和 `DesignTokens` 仍对调用方公开；`TableDensity` 只约束档位名称，**不读取**各档数值。
- `frontend/src/design-system/index.ts:1` 导入 `styles.css`，后者首行导入 `tokens.css`；这是当前页面获得 CSS 数值的入口。`PageHeader/Component.tsx:7` 另导入局部 CSS；`DataTable/Component.tsx` 的基础 CSS 从组件入口引入。没有从 JSON 自动生成 CSS 的现行脚本或运行时桥接可作为假设。
- `frontend/src/design-system/__tests__/foundation.test.tsx:865–980` 读取两份 JSON 并要求对象相等，但只把 `tableDensity.comfortable.rowHeight`（以及其他列出的 token）与 CSS 比较，**没有比较上述四个漂移字段**。同文件 `:489` 断言 PageHeader 规则引用 `--font-size-2xl`；`:2599` 固定 standard X=10px。`DataTable.test.tsx:1011` 覆盖工具栏密度选项的组件使用，e2e fixture `frontend/e2e/fixtures/data-table-appearance.html:28` 使用 standard；这些不是 16/16/12 的依据。
- 对 `frontend/src`、`frontend/e2e`、`scripts`、`backend` 的 TS/TSX/JS/MJS/CSS 做字段名、`tokens` 导入、JSON 路径、CSS 变量名及对象动态访问检索：生产源码中没有 `tokens.typography` / `tokens.tableDensity` 值消费；`pageTitle` 在 `App.tsx:883`、`AiInsightsPanel/Context.ts:7` 等出现的是**页面标题文本**，不是同名设计 token；`features/product/costModel.ts:155–156` 的局部 `tokens` 是公式词法数组。匹配到的 JSON 读取集中在 `foundation.test.tsx` 的静态校验。此结论以当前仓库可见源码和基线为界，不能排除仓库外的公共导出消费者、运行时反射或未来新增的动态读取。
- CSS `--font-size-3xl`（28px）与 `--font-weight-bold`（700）是基础尺度变量，不是 `pageTitle` 角色别名；`--font-size-2xl` / `--font-weight-semibold` 才是当前 PageHeader 所用映射。`--table-density-*-cell-padding-x` 是当前表格档位变量，`--table-cell-padding-x` 是组件内别名。首次校验映射必须把这些层次显式列出，避免按同数值误连角色。

## 本调查可支持的判断与未证实项

源码静态链支持：把两份 JSON 同步校正为 `pageTitle=22px/600` 和三档 `cellPaddingX=14/10/8px`，同时保持现有 CSS 数值与 `foundation.test.tsx:2599` 的 10px 断言，**不会经当前仓库已发现的生产 TS 直接改变这两处渲染**。校值后的映射校验应新增四字段与 CSS 的对应断言，并继续检查两份 JSON 相等；避免只测 JSON 副本同步而漏掉 CSS 漂移。

未在本调查运行浏览器、API 或全门禁；因此这里只证明源码路径，不宣称计算样式、长中文列宽、触摸/根密度组合及全部用户旅程实测通过。公开 `tokens` 对象可能由仓库外消费者或后续代码动态读取，缺少仓库外使用清单；如计划保留兼容旧值，需提供真实消费语义与迁移要求，不能仅因导出存在就推定 28/700、16/16/12 是受保护的业务能力。
