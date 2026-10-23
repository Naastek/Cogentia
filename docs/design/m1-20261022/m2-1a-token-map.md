# M2 批次 1a：运行令牌映射清单

基线：`2f0193c`，2026-10-22。机器可读清单为 [`token-map.json`](../../../frontend/src/design-system/tokens/token-map.json)。本批只校正约定的五个 JSON 字段并建立映射校验；本文登记现有 CSS 和公开 JSON 的实际关系，不授权生成 `tokens.css` 或顺手修正其他漂移。Owner 在每项中固定为“DS 维护负责人（待定，本轮由实现者代记，M2 结束前实名）”；每项均有退出条件。

## 覆盖与比较口径

`entries` 用 `file + selector + property` 唯一定位声明。`tokens.css` 五个作用域共有 **459** 条声明：`:root` 285、暗色 145、减少动效 21、紧凑密度 4、舒适密度 4；另加 `styles.css` 顶层 `.ds-page-header h1` 的 3 条排版声明和已存在的面包屑字号，合计 **463** 项。分类为 `mapped` 372、`derived` 25、`legacy-alias` 24、`css-only` 42。另有 `consumerRules` **4** 项，冻结DataTable三档横向留白别名（含default兼容）及th/td终端padding表达式；两组合计覆盖467条CSS声明。运行时 `tokens.json` 共 **487** 个叶子；376 个不同叶子被映射引用，其余 **111** 个放在 `jsonOnly`：元数据 3、历史公开 JSON 97、符号字体族角色 11。两侧覆盖按叶子及声明逐一计算，允许多个 CSS 声明引用同一语义 JSON 叶子，不允许同一 CSS 声明重复登记。

- `mapped`：CSS 直接声明值对应 `token`。同值但语义不同不能绑定，例如地图色阶与图表顺序蓝色阶。
- `derived`：`expected` 是未经改写的 CSS 表达式；逐级解析 `var()` 后才对照 `token`。布局角色复用空间刻度，表格部件使用语义色/基础排版变量；PageHeader 角色通过具体 h1 规则连接。`--color-scroll-edge-shadow` 的 JSON 和 CSS 均是同一条 `color-mix(...var(--color-text-primary)...)` 表达式，应在相同主题作用域下解析两侧的变量。
- `legacy-alias`：根作用域的 24 个 `--status-*-{fg,bg,dot}` 旧别名指向对应 `--color-status-*`；保留原式并解析检查。迁完调用方再删除别名及登记。
- `css-only`：42 项逐条保留精确 `expected` 与原因，包括亮/暗 `color-scheme` 两项、亮/暗地图色阶 16 项、减少动效 21 项、表头字距 1 项、CSS modal 层级 2 项。无通配或“所有变量默认忽略”规则。

指定五处校值后的实值是 `typography.role.pageTitle.fontSize=22px`、`fontWeight=600`，以及 `tableDensity.{comfortable,standard,compact}.cellPaddingX=14px/10px/8px`。PageHeader 的 `h1` 从 `--font-size-2xl`、`--font-weight-semibold`、`--line-height-tight` 得到 22px / 600 / 1.2；字体族由 `styles.css` 的 `body { font-family: var(--font-family-sans) }` 继承，`typography.role.pageTitle.fontFamily="sans"` 作为符号引用列在 `jsonOnly`。PageHeader 的 `color` 和 `margin` 不是 pageTitle 排版角色字段；现有两个响应式 h1 规则仅设置 `overflow-wrap`。守卫检查PageHeader家族选择器的font/font-size/font-weight/line-height/all声明；面包屑现有字号显式登记，其他未登记或条件覆盖必须失败，不能只精确匹配原始h1选择器。

表格三档横向内边距经 `--table-density-*-cell-padding-x` → `.ds-table-density-*` 的 `--table-cell-padding-x` → th/td的 `padding` 消费。`consumerRules`逐条冻结三档别名表达式并解析回对应JSON；standard与default在同一选择器组中。最终padding引用同时消费局部纵向与横向变量，不存在单个对应JSON标量，因此冻结完整消费表达式，并与三档别名联动检查；不把局部变量错误地当作根变量。针对已登记的DataTable单元格消费范围，新增未登记的padding覆盖同样失败。此处是有边界的消费链校验，不是任意CSS选择器、其他样式文件或全部浏览器级联的通用证明。具体静态消费链见同目录 [`m2-1a-consumers.md`](m2-1a-consumers.md)。

## 已发现但本批不校正的差异

`tableDensity.part` 是 `tokens.ts` 公开的历史 JSON 结构；CSS 已把表格部件转向 `color.surface.*`、`color.text.*`、`color.border.subtle` 和基础排版变量。它们被逐项列入 `jsonOnly`，不因偶然同值而假装一致。可见差异包括：`headerBg` JSON `#F3F6F9` 对 CSS `--color-surface-header` `#F7F7F8`，`headerText` `#5C626A` 对 `--color-text-secondary` `#555B65`，`rowHoverBg` `#F0F5F9` 对 `--color-surface-hover` `#F1F2F4`，`rowStripeBg` `#F7F9FB` 对 `--color-surface-sunken` `#F7F7F8`，`borderColor` `#E5EBF0` 对 `--color-border-subtle` `#E5E7EB`，`sortIconColor` `#646970` 对 `--color-text-tertiary` `#656D76`。`rowSelectedBg` 暂同为 `#EDF2F7`，但 CSS 实际引用 `--color-surface-selected`，不是从历史表格 JSON 生成。`headerHeight` 与 `frozenShadow` 在 token CSS 没有同名角色声明。

`typography.role.tableHeader.letterSpacing` 在 JSON 为 `0.02em`，而 `--table-part-header-letter-spacing` 当前为 `0`，是真实漂移；CSS 项记为 `css-only`，JSON 角色仍列在 `jsonOnly`。`border.role.*` 中的历史颜色、`zIndex.drawer/drawerStacked` 与 CSS 的 modal 角色、部分未接入 CSS 的排版/圆角/阴影角色同样显式保留，不依赖值近似来改名。暗色图表缺少 JSON 对应的地图色阶；`color.chart.sequentialBlue` 也不能冒充地图色阶。此轮只登记这些差异，后续须核查公开结构的仓库外消费者与具体组件语义，再决定迁移或废弃。

当前仓库生产 TS/TSX 的定向检索只发现 `tokens.ts` 导入并公开整份 JSON 及其类型，未发现对上述历史 JSON 叶子的直接值读取；`foundation.test.tsx` 读取 JSON 做静态断言。这是当前仓库的源码证据，不代表仓库外调用者不存在。CSS 声明及 PageHeader 路径均按现有源码登记；文档本身不构成浏览器计算样式或线上验收。
