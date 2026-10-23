# Cogentia Design System 目标架构与迁移契约

> 状态：M0已按独立审阅修订；D01/D02/D03/D05/D06已确认；M1有界基线已采样，M1尚未完成。M2批次1a另获校值、映射和校验授权。
>
> 核查日期：2026-10-22（Asia/Shanghai）。M0/M1原代码基线为 `b047b5a8`；M2批次1a基线为 `main` / `2f0193c3ce577e208f06d99276d3aa706bce678e`。
>
> 当前授权范围：M2批次1a校正指定五处JSON值、同步断言、登记消费者与映射、增加漂移校验和测试、完成本地零变化验收及独立评审。不生成CSS、不改渲染/业务代码、不升级依赖、不动B01–B07；本批不提交、推送或部署。
>
> 本文中的“现行约束”继续有效；“目标契约”“建议”按第12节确认状态执行。M2批次1a的专项授权不扩展到其余M2–M5工作；历史完成声明不作为当前运行证据。

## 1. 决策摘要与阅读约定

建议保留 Cogentia 的模块化单体、自有 Design System、`@ds` 公共入口、克制蓝灰品牌、中文优先、紧凑桌面与可操作的窄屏体验。此次演进的中心是**职责清晰、来源可校验、完整任务可验收**，不以新增目录、包装组件或替换组件库衡量进度。

当前已经具备较完整的控件、表格、浮层、反馈、主题、滚动和应用 Adapter。主要缺口是规范与运行事实不完全一致，Token 同步检查不完整，组件内部样式仍有页面挂接，页面模式覆盖与完整旅程证据尚未形成统一目录。先建立同条件基线，再兼容演进，最后推广经过真实任务检验的模式。

优先决策见第 12 节；证据登记见第 13 节。本文统一使用以下标签：

| 标签 | 含义 | 不能据此推断 |
|---|---|---|
| 事实／静态 | 本次阅读源码、配置、类型或运行只读扫描得到 | 浏览器效果、后端实测、当前线上状态 |
| 已运行测试 | 本次实际执行且有结果、范围和环境记录 | 未覆盖页面、人工可用性、生产发布 |
| 本地交互验收 | 真实隔离 PostgreSQL + backend + frontend，按任务操作 | 线上数据与真实设备全部通过 |
| 外部原则 | 已读取的 Carbon / Ant Design 官方资料 | Cogentia 已采用或天然满足 |
| 建议／目标 | 基于上述证据提出的项目选择 | 已确认的业务决策或实施授权 |
| 未验证 | 尚无对应证据，或证据不适用于当前基线 | 失败，也不能当作通过 |

M1的全量运行验收仍未完成。M2批次1a复用M1隔离数据卷与现有样例，不改不删样例；项目要求的 `check-all.sh` 自动检查与真实业务旅程验收分别记账。

## 2. 当前事实、冲突与演进起点

### 2.1 工作区与来源

M0 执行者自述：开始核查时执行 `git status --short` 无输出（原始输出未另存）；`git branch --show-current` 为 `main`，`git worktree list` 只有主工作区。此次修订启动时同组命令确认仍为同一HEAD，已有README修改与本文未追踪，不能把该状态写成当前干净。可见聊天清单未发现另一个正在编辑 Cogentia 的任务；这不是对所有外部编辑器的排他保证。审计 worker 只读源码，分别输出临时研究材料，由主任务独占本文和索引编辑；没有创建 worktree。

当前事实来源按 [开发规范](../development-standards.md) 的优先级使用：

1. [AGENTS.md](../../AGENTS.md) 的数据安全、业务、架构和授权约束。
2. 后端运行契约、权限投影和测试；前端真实类型、调用方和运行实现。
3. [routes.ts](../../frontend/src/app/routes.ts)、角色 `visiblePages`、路由角色门及 [pagePermissionMap.ts](../../backend/src/auth/pagePermissionMap.ts) 共同决定页面访问；源码 `released` 不是部署证明。
4. [当前架构](../architecture.md)、[UI_SYSTEM_CONTRACT.md](../../UI_SYSTEM_CONTRACT.md)、[CLAUDE.md](../../CLAUDE.md)、[README.md](../../README.md)。发生冲突时记录冲突，不能用低优先级 UI 文字恢复失效业务规则。
5. `docs/design/01–08`、`component-props.ts`、`09/10` 等保留原始设计意图，但每条涉及当前行为的主张都须回到代码和有效决策核对。`07-acceptance-checklist.md` 的“10/10”是当时设计产物检查，不是当前产品验收。`docs/reports/`、`docs/superpowers/` 和 `.superpowers/` 只作历史证据。

本轮阅读范围覆盖上述根文档、`docs/design` 中设计契约、Token、组件、页面、交接、样板、验收及销售工作区／地域设计；并检查 DS、Business Components、App、Feature 的关键实现、架构/UI 检查器、组件与页面测试、Playwright 和本地 fixture 入口。没有逐页运行全部产品，也没有宣称完成所有覆写和调用方的全量清单。

### 2.2 现有实现及证明边界

| 核查项 | 当前事实与定位（行号对应本次基线） | 建议／分析与剩余问题（非运行验收事实） |
|---|---|---|
| 分层与入口 | `design-system/index.ts:1–11` 汇出 components、layout、overlays、patterns、primitives、tokens、Icons 和 ScrollbarsProvider；`docs/architecture.md:17–63` 定义依赖方向 | 保留入口和模块化单体；物理目录不完全等于语义层 |
| 导航 Adapter | `layout/AppShell/AppNavigation.ts:3–16`：`resolveHref`，可选 `navigate/breadcrumbs`；`App.tsx:75–104,1070–1077` 注入生产能力 | 能承接 base path、导航与返回入口，不应承担各 Feature 查询状态机 |
| 语义仍嵌在DS | `layout/Sidebar/reservedCenters.ts` 保存具体业务中心、路由、权限和角色ID；`app/routes.ts:1,33–40` 读取它。`tokens/status-map.ts` 保存业务中文状态映射，StatusBadge直接消费 | 当前无反向导入违规，但语义并非完全与应用无关；目标应区分通用呈现与应用/领域配置，先兼容，不宣称已经彻底解耦 |
| 表格 Adapter | `components/DataTable/TablePreferenceAdapter.ts:34–47`：load/save/reset 与可选视图 API；`app/tablePreferenceAdapter.ts:1–40` 接 API | 可复用；保留个人／角色／系统视图、版本冲突和无 Provider 的默认退化 |
| 通用组件调用 | 非测试 Feature/Business 文件口径：DataTable 有35个文件引用（其中31个有JSX使用）；DatePicker 24、FilePicker 11、ListPagePattern 1均为含对应JSX字面量的文件数 | 是有界静态计数，非路由数、渲染次数或成熟度；其他页面模式和间接组合须在 M1 完整盘点 |
| 页面模式 | `patterns/types.ts` 及五种 Pattern 提供结构与 slot；ListPagePattern 组合 FilterBar/DataTable，WorkflowPagePattern 组合步骤与内容 | 已存在布局骨架，不自动提供业务查询、提交、URL 恢复或导入状态机 |
| 浮层与动效 | `overlays` 已有 Portal、OverlayManager、FocusTrap、Presence、FloatingLayer、useReducedMotion | 复用基建；JSDOM 测试不能证明真实焦点、视口定位、触控和屏幕阅读器效果 |
| 反馈 | `NotificationStore/Provider`、acknowledgement、OperationNotification、FeedbackNotice、ContextNote、app/feedbackAdapter 均存在 | 统一责任主要是调用方分类与证据补齐，不是再做一套通知组件 |
| 深层导入与层间依赖 | 本轮架构扫描通过：505 个生产文件、0 项例外；UI 扫描通过：424 个生产前端文件、1 项有界债务 | 在检查器覆盖范围内未发现违规；不等于所有动态行为、视觉或文案合格 |
| 页面 CSS 挂接 | `.ds-*` 后代选择器粗检约 139 行，含合法局部布局；例 `OutboundPages.css:29,52,188,397,412,627–637`、`AiInsightsPanel/styles.css:243,304` | 不能全部判为违规或批量删除；M1 分为容器布局、组件扩展、内部视觉覆写三类 |
| 专业矩阵 | `ProductDetailPage.tsx:4967,5056` 两个原生表格；检查器对该文件上限为 2 | 有界编辑矩阵例外，不是普通清单先例；不豁免原生输入控件 |
| 样例／测试 | 存在 DS 回归、Pattern 测试、页面测试与 `frontend/e2e`；本轮未发现统一组件 stories/demo 目录 | 测试 fixture 是可重复输入，不等于可供用户检查的组件目录或已登录业务样板 |

### 2.3 Token 实际值与同步关系

目前关系为：两份手工维护的 JSON 副本 → `tokens.ts` 直接导入运行时 JSON；CSS 独立声明变量，测试覆盖部分对应关系。另有 `overlays/motion.ts` 手写生命周期时长常量。没有找到覆盖全部 Token 的确定性生成入口。`tokens.ts` 本身不是另一份独立数值源，但不能因此忽略其他 TS 常量副本。

| 项目 | 当前真实值／行为 | 来源 |
|---|---|---|
| 品牌与表面 | 浅色主色 `#315577`、正文 `#24272B`、应用底 `#F7F7F8`；深色主色 `#A6BED8`、正文 `#F4F4F5`、应用底 `#181A1E` | [运行时 JSON](../../frontend/src/design-system/tokens/tokens.json) `5–43,139–184`；CSS 对应主题 |
| 中文与数字 | sans 优先 PingFang SC / Microsoft YaHei / Source Han Sans SC；numeric 使用等宽数字字体栈；字号 token 从 11px 到 34px，常用正文 13/14px，页面标题 22px | JSON `186–220`、[tokens.css](../../frontend/src/design-system/tokens/tokens.css) `145–156`；不把最小 Token 当作业务正文推荐字号 |
| 控件与密度 | 当前契约桌面 34px、触控目标 44px；表格 comfortable/standard/compact 行高 44/36/32px；全局 density 还改变 standard 的实际行高 | CSS `209–220,502–514`，`styles.css` 响应式规则；需组合验证页面密度与表格局部密度 |
| 圆角 | xs/sm/md/lg/xl = 4/6/8/10/12px；普通控件非胶囊 | CSS `190–196` |
| 双 JSON | `docs/design/tokens.json` 与运行时 `tokens.json` 字节相等 | 本轮 `cmp`；`foundation.test.tsx:864–980` 有相等与部分映射测试 |
| 实证漂移 | JSON 的三档 `cellPaddingX` 为 16/16/12px；CSS 为 14/10/8px，DataTable 消费 CSS | JSON `313–331`、CSS `209–220`、`styles.css:1528–1547`；门禁通过仍未捕获该漂移 |
| 标题角色漂移 | JSON 的 `typography.role.pageTitle` 是 28px/700；当前 PageHeader CSS 使用22px/600 | JSON `221`、`styles.css:4562–4567`；首次生成必须明确角色映射并保持现有呈现，不能直接放大/加重标题 |
| 用户主题偏好 | `system/light/dark`、density、reduceMotion 通过 HTML data 属性应用；UI 配置可本地保存 | [uiPreferences.ts](../../frontend/src/lib/uiPreferences.ts)；不包含认证令牌，不扩展令牌存储许可 |

品牌方向以当前有效 UI 约束和运行值为起点。不得从旧文档恢复朱红主色，也不得在本轮悄悄把 CSS 改成 JSON 的密度值。建议 M1 拍摄实际密度基线；M2 首次来源收敛保持当前计算样式，数值调整另附场景证据。

### 2.4 冲突登记与文档收敛方案

以下记录M0代码基线中的冲突。M1本轮已获D04授权并勘误活UI契约中的锁月、dialog时长及Token来源说明；表中旧行号用于定位原基线，不是修订后文件行号。历史设计文件保持原文与时间语境。

| 编号 | 冲突 | 当前依据与处理方案 |
|---|---|---|
| C01 月结 | `UI_SYSTEM_CONTRACT.md:16,40–45,642,672,757` 等仍写全局锁月状态、禁写与后端 409；`docs/design/01,03–06,08–10` 也有锁月、反结账和旧流程 | 现行 `AGENTS.md:19`、`CLAUDE.md:39–54`：月结只读历史，不再锁月。本轮已勘误活 UI 契约的职责、状态矩阵和验收项；保留历史快照标签，移除新建锁月/解锁/按月禁写要求。本轮不改历史设计；通过本文冲突索引标注失效要求，不把旧计划改写为新完成报告 |
| C02 Token 来源 | `02-design-tokens.md:10–35` 自称唯一来源、使用 `#C8251C`；正文旧行高 52/40/32，旧动效 80/140/200/280ms；双 JSON 与实际 CSS 也有部分差异 | 将 Markdown 降为生成的说明／决策说明；以运行时 JSON 为目标权威输入，补映射与生成，先兼容当前表现；见第 5 节 |
| C03 动效说明 | 活 UI 表写 dialog 180/140ms；当前 JSON/CSS overlay 实为 160/120ms；`overlays/motion.ts` 独立手写时长，其中 route=120ms，而 CSS/JSON route=240ms | 现有Presence消费preset；route常量未见生产直接消费，不能声称页面实际播放120ms。将TS生命周期常量纳入生成/校验，先记录实际运行值为M1基线，确认后统一 |
| C04 旧 Props 与覆盖声明 | `component-props.ts` 有 `persistKey/batchActions/pagination` 等旧设计接口；实际 DataTable 是 `preferenceKey/savedViews` 等；`07` 宣称设计产物已验收 | 以真实公共 TS 导出为兼容基线；旧 Props 不作为调用合同。M1 建目录映射，逐项给当前测试与使用方，未证实能力不标 stable |
| C05 信息架构／设备 | 旧文档固定 8 或 11 中心、不做移动适配；当前 routes、720px 窄屏与 coarse pointer 规则已演进 | 导航与发布状态由路由及权限投影产生；保持现有窄屏/触控支持，不复活固定中心数量和桌面专用限制 |
| C06 样式边界 | 活 UI 契约允许 scoped `.ds-*` 布局挂接，但同时禁止特定内部前景/圆角覆写 | 逐条登记现存挂接；目标只允许公开 variant/slot/Token 和宿主容器布局。先补真实公共扩展点，再迁移调用方；不扩大白名单，不一次性删 CSS |
| C07 业务删除与未来能力 | 旧设计写绝对禁止物理删除、允许反结账、统一批量/虚拟滚动等；现行规则和 API 有明确归档后无引用/草稿二次确认边界 | 遵循当前后端与 AGENTS；DS 不定义删除资格，不新增反结账或批量写入。历史 `locked` 枚举不等于可操作锁月状态 |
| C08 本地验收库名 | AGENTS／开发规范概述要求隔离 `cogentia-local`；现对账/UI fixture 硬要求 Compose identity 为 `cogentia-local`、PGDATABASE 为 `cogentia-reconciliation-local` | 用户在M1已明确确认：环境身份cogentia-local，本任务独立物理库cogentia-reconciliation-local，沿用现成fixture；本次验收按该解释执行，不改安全断言、不碰旧卷。适用范围及证据见M1 decisions/runtime记录 |

月结的直接运行证据：`backend/src/app.ts:5332–5351` 保留 GET 读取；`backend/tests/sales-attribution.test.ts:78–90` 断言旧 lock POST 返回 404 且历史月改派成功；`sales-order-reaggregation.test.ts:404–416,433–466` 覆盖历史月重聚合；`price-calendar.test.ts:152–166` 覆盖历史月规则修改。这里先证明测试内容存在，本次运行结果另见第 13 节。前端现成回归守卫 `frontend/src/api/__tests__/errorGuidance.test.ts:15–19` 将 `SETTLEMENT_MONTH_LOCKED` 固定为仅返回普通兜底message、无锁月专属重试动作，不能重新识别为锁月引导或重试建议。不得把其他真实的版本冲突、退款关联冲突、人工对账保护 409 一并移除。

## 3. 目标职责与依赖契约

### 3.1 逻辑分层，保持现有物理结构

| 层 | 拥有的责任 | 排除的责任 | 当前承接位置与演进 |
|---|---|---|---|
| Foundations | 基础值、语义角色、主题、字体、密度、层级、图标与 motion Token | 业务状态流、权限决策、页面专属色 | `design-system/tokens`、icons、样式；先建立来源与映射，不为了八层创建八个新目录 |
| Interaction Infrastructure | Portal、定位、层栈、焦点约束/恢复、Presence、滚动、通知生命周期、reduced motion | HTTP、数据缓存、写入取消、业务恢复 | 复用 `overlays`、`scrollbars`；基础行为可测且能独立装配 |
| UI Primitives | Button/Input/Select/DatePicker 等最小可操作控件、标签与错误关联 | 加载具体业务选项、提交业务数据、推断角色 | 保留 `primitives`；复杂选择仍由共享控件承接键盘与浮层行为 |
| Design System Components | 表格、筛选、摘要、反馈、Modal/Drawer、组合布局及通用状态呈现 | 端点、领域唯一性、数据完整性推断 | 保留 `components/layout/overlays`；DS 所有权不由文件夹名称独立决定 |
| Page Patterns | 页头、主辅区、筛选、列表、步骤、详情 section 的通用结构与响应式 slot | 业务查询、URL schema、提交/重试/导入流程引擎 | 复用五种 Pattern；先检查真实组合是否契合，不强迫把复杂工作区塞入 ListPagePattern |
| Business Components | 多页面可复用的领域表达和领域组合、领域格式/状态的适配 | 通用浮层重造、Feature 深导入、替代后端权限 | `business-components`；领域控制器需要 API 时通过清楚的业务接口组合，不倒灌到 DS |
| App Shell／应用装配 | 路由、会话、权限上下文投影、主题偏好装配、生产 Adapter、导航与全局反馈装配 | 领域业务状态机、组件内部视觉 | DS AppShell 保留纯视觉壳；App/AuthenticatedShell 提供应用上下文。现有 Sidebar 的配置/权限辅助先兼容，再审视哪些应由 App 传投影 |
| Feature Screens | 具体任务、查询/缓存身份、领域状态机、校验编排、写入和失败恢复、URL 与返回上下文 | 自建通用控件、绕过权限、控制 DS 私有 DOM | `features`；允许必要业务复杂度，不能把它转成通用组件中的业务名称分支 |
| 后端（跨层最终边界） | 权限、字段脱敏、数值与业务校验、事务、审计、历史事实、并发与幂等 | 依赖 UI 是否禁用或动画是否结束来保护数据 | 继续沿用现有 HTTP / workflow / repository；本迁移不改变业务口径 |

```text
App 装配 → Feature → Business Components → @ds 公共入口
App 生产 Adapter ────────────────→ DS 定义的窄接口
DS Page Patterns / Components → Primitives / Interaction Infrastructure → Foundations
Feature / 业务控制器 → API → 后端授权、校验、事务与审计
```

这是允许依赖的主要方向，不要求每次调用经过所有层。Feature 可以直接使用 `@ds`；DS 不得通过 `lib` 间接引回 app/api/features。Repository/Workflow 的 Express 边界不变。生产调用方不得使用 `@ds/*` 或相对路径进入 DS 内部；内部基础设施虽可能由根 barrel 导出，也不意味着 Feature 获准直接调用 Portal/FocusTrap 组装私有浮层。

### 3.2 有依据的调整及兼容

本表“收益”“调用方影响／兼容方式”均为建议与架构分析，不代表迁移后效果已经运行验证；“现有问题”可由前述源码定位复查。

| 调整建议 | 现有问题与收益 | 调用方影响／兼容方式 |
|---|---|---|
| 明确语义层与目录层的区别 | UI 契约把 MoneyText 等列入 Business，实际在 primitives；避免仅为表格一致而搬文件 | 通用格式与遮罩机制留在 DS；“何种单位、金额口径、状态值代表什么”由领域适配。先不改导出、不批量搬目录 |
| Token 输入/生成职责集中 | Markdown、JSON、CSS 可漂移 | 保留现有 `--color-*`、`--motion-*`、`tokens` 访问和主题属性；映射层支持旧名。新增生成入口需授权后实现 |
| 收回组件内部样式所有权 | scoped CSS 仍可依赖私有 DOM | 先从两个真实场景提炼 variant/slot/组件 Token，旧调用并存；计算样式、布局、交互证据通过后逐条去覆写 |
| Page Pattern 定位为结构而非超级页面 | 已有骨架不等于完整任务；粗计使用低 | Pattern 支持必要公开 slot，Feature 保持状态和查询；不因采用率低立即增加包装器或强制无差别改造 |
| 收紧应用能力入口 | 现有 Adapter 已有效，继续增加全局单例会破坏独立性 | 复用导航、偏好、反馈 Adapter。保持无 Provider 安全退化与独立组件测试；新接口只按真实变化点增加 |
| 分离具体导航/状态词典与通用呈现 | DS内仍有业务路由、角色ID和中文状态映射；明确配置所有者能减少新增业务对DS的改动 | 目标由App拥有生产导航投影，领域拥有状态→语义/标签映射；通用Sidebar/StatusBadge继续呈现。先登记现有`reservedCenters`、`resolveStatus`调用，保留兼容数据/导出，迁移后才退出；禁止DS反向re-export App实现 |

`AppNavigationAdapter` 继续负责 href/base path 与可选导航；返回上下文由 App 导航机制配合 Feature 的 URL schema 表达。`TablePreferenceAdapter` 继续承接偏好与保存视图，DS 不持有 API Key、令牌或 API client。会话切换使旧请求失效、清理上个身份的视图/敏感内容，是 App 与 Feature 必须提供的生命周期；不能仅关闭动画视为完成。

### 3.3 共享任务能力的准入

提升为共享任务能力前，必须提交两个**真实、长期、独立**的页面/业务适配场景、共同不变量、排除责任、独立运行与移除试验。相同页面的两个 Tab、同一流程两个入口、同一组件的两个测试 fixture 不自动算两个独立业务场景。

| 候选能力（尚未批准提取） | 真实候选场景 | 可共享不变量 | 必须留给业务／移除试验 |
|---|---|---|---|
| 未保存离开保护 | 价格日历编辑、产品资料编辑 | 脏状态由调用方给出；取消离开保留输入；确认后仅执行一次导航 | 不决定字段差异、保存、草稿寿命或写入取消；移除价格日历后，产品页及导航 guard 独立运行 |
| 来源修复后返回 | 销售异常、出库导入冲突修复 | 来源身份可校验、返回目标明确、回读最新状态、失效对象有出口 | 不共用货品匹配规则、导入确认和销售重聚合；移除一种适配后另一种不得依赖其路由/枚举 |
| 列表与详情上下文 | 销售异常、内容视频清单/详情（第二场景须 M1 验证） | 明确 URL schema、选择 ID、读取生命周期、返回点 | 不统一业务筛选项、不隐式保存所有页面状态；第二场景证据不足时保留局部实现，不晋级 |

共享 API 不得出现 `if businessName === ...`，也不得以大量开关容纳各业务流程。若移除一个适配场景使另一个不能工作，说明边界未成立。纯基础 Token、焦点原语的必要性由平台不变量证明，不需要伪造两个业务状态机；“两个场景”门槛主要约束新增/提升的共享任务能力。

## 4. Carbon 与 Ant Design 的使用边界

研究转译表及逐页官方来源见第 14 节。Carbon 主要提供基础体系、组件状态、无障碍、交互与贡献治理的参照；Ant Design 主要提供企业任务组织、渐进披露和主题分层的参照。官方页面的 API 是其自身实现的契约，不直接成为 Cogentia API。

不预设安装 Carbon React、Ant Design React、Storybook、CSS-in-JS 或动效库；保留当前 React/Vite/CSS 与自有实现。确有能力缺口时，提交单独的依赖决策：缺口与最小复现、继续自有实现的成本、候选依赖的键盘/中文/主题兼容、增量压缩包体与懒加载测量、维护活跃度与许可证、安全更新责任、迁移调用方数量、回退/移除成本。不得用“业界标准”替代成本和实际验收。

## 5. 视觉、Token 与扩展契约

### 5.1 唯一来源的目标方案（D02已确认分批推进）

建议以 `frontend/src/design-system/tokens/tokens.json` 为可机器校验的唯一数值输入。既有扁平/分组键可先保留，不要求一次改成另一种 Token 标准。将映射与派生规则显式化：

D02已确认先校正JSON到当前实际表现并保留同步CSS断言。M2批次1a仅建立[受控映射与漂移校验](m1-20261022/m2-1a-token-map.md)，CSS仍手工维护，CSS-only与历史公开JSON仍显式登记；下图是后续来源收敛目标，不表示本批已经生成CSS或实现JSON独占权威。

```text
运行时 tokens.json + 明确映射/派生规则
  ├─ tokens.css：基础、语义、组件别名、light/dark/density/reduced-motion
  ├─ tokens.ts：JSON 导出及公共类型；motion.ts 等生命周期常量同源派生
  ├─ docs/design/tokens.json：只读同步副本
  └─ Token 说明表：生成的值 + 人工维护的用途、禁用场景、决策理由
```

三个层次按责任组织，不必立即重命名所有变量：基础值（色阶、空间、字体和时长）→ 语义角色（文字、表面、动作、状态、层级）→ 组件变量（table header、field、menu 等已证实的局部用途）。组件 Token 引用语义角色；Feature 不直接挑原始色阶拼新主题。领域状态到语义色的映射另属业务表达，不让 Token 推导业务状态。

未来生成/校验入口必须能在临时目录输出并比较，重复执行无差异，不访问网络；检查遗漏、孤立引用、重复键、循环别名、主题缺项、无效单位、未声明派生和所有已发布映射。CSS-only 的 layout、control、chart-map、兼容名必须分类为权威输入、明确派生或带退出条件的兼容项，不能因 JSON 没有就被删掉。首次收敛不改变截图和计算样式；实证差异先登记、决定，再同步。

旧变量和 TS 入口采用单向别名兼容，不同时维护两套可写数值。删除须有全量生产调用检索、替代映射、受影响主题/密度验收、独立评审；没有任意承诺“若干天后自动删除”。账号偏好迁移须保留用户选择，不重置为新默认。

### 5.2 Feature 可以与不可以控制的范围

| 范围 | 合法方式 | 不允许 |
|---|---|---|
| 业务容器布局 | 容器宽度、grid/flex、顺序、换行、使用 spacing Token；按内容可用宽度响应 | 改 `.ds-app-shell/.ds-sidebar/.ds-app-content`，用宽泛 span/svg 选择器改控件前景 |
| 组件形态 | 当前公开 `size/variant/density/fit` 等实际 props；经评审新增语义 variant | 拼 `ds-*` 假控件、改私有 DOM、以业务页面名定义 variant |
| 组合内容 | `SectionHeader`、`ActionGroup`、Pattern 公共 slot、DataTable column render/toolbar accessory 等 | 用 slot 绕过按钮、浮层、值格式、滚动和权限契约 |
| 组件变量 | 只有目录明确标为可扩展的组件 Token，可在批准范围内设置 | 看到 CSS 变量就当公共 API；Feature 重设全局语义颜色、状态前景/背景或焦点样式 |
| 上传／日期／滚动 | FilePicker；DatePicker `date/month/range/time`；`ds-scrollarea` + ScrollbarsProvider | 原生 date/month/time 输入、隐藏 file input、自建滚动条、为密度缩小触控命中区 |

现有公共类型中 `className/style` 的存在不自动允许内部视觉覆写。已有例外先登记，只有补足替代能力后退出。新增共享 variant 应有语义、状态全集和真实调用方；不做“万能 style 对象”来规避约束。

### 5.3 视觉验收方法

保留中性工作区、单一克制主色、安静分隔、当前图标族、中文业务名称。信息密度来自对齐、少一层容器和少重复说明，不能靠不可读小字、隐藏风险或缩小交互目标实现。

每次基础变更比较 light/dark、system 跟随、standard/compact/comfortable、鼠标与 coarse pointer、桌面与窄容器的实际计算样式和截图。普通文字前景/背景维持 4.5:1；焦点与必要图形标记维持 3:1；禁用文字遵循项目更严格的可读约束。测量包括 hover/selected/disabled/loading、表格冻结区、portals、图表 tooltip 和 alpha 混合后的真实背景，不能仅检查 Token 色值。

数字按列对齐，长中文不截断关键操作；必要截断须支持键盘/触控读取全文。中文字体缺失与 fallback、200% 缩放、输入法组词、长编码、无权限遮罩、宽表滚动要有样例。图标通过公共 `Icons`；图表/地图、考核文档字体和 iframe 属独立资产边界，核验加载、base path、缺失 fallback、许可和构建产物，不因统一网页字体改写打印文档或外部来源内容。

## 6. 组件、模式与治理目录

### 6.1 目录字段与成熟度

M1 目录以公共导出和真实使用方双向生成初表，再人工补语义。每项必须有：ID、所属逻辑层、物理位置、公共符号/类型、责任角色及实名认领状态、成熟度、调用方、必要状态、扩展点、最小样例、自动测试、真实浏览器证据、例外、替代入口和退出条件。样例只用合成数据，不默认添加 Storybook 或生产路由。

本轮统一标记 **implemented / evidence-pending（已有实现，成熟度待核验）**；这不否认现有稳定运行，也不凭调用数量授予 stable。

| 成熟度 | 基础规范／Token | 通用原语／组件 | 复杂任务模式／业务组合 |
|---|---|---|---|
| proposed | 用途、责任、兼容映射待确认 | 契约与最小样例待确认 | 两个真实场景、不变量和业务排除项待证实 |
| experimental | 可重复生成，已知差异受控 | 有受控调用方、基本状态和明确限制 | 只在明确样板范围试用，有回退，不全站推广 |
| candidate | 全映射、双主题、对比度与兼容通过 | 公共 API、状态、键盘、中文/窄屏、motion 与调用方回归通过 | 两个独立完整任务验收通过；去掉一场景仍独立运行 |
| stable | 责任人认领、变更与弃用规则有效 | 测试+真实浏览器证据齐全，无未解决阻断问题 | 同条件体验目标通过，状态/恢复/权限/业务结果均证明，维护责任明确 |
| deprecated | 替代映射与消费者清单已记录 | 禁止新增调用，提供迁移路径 | 旧旅程可完成，恢复与历史数据兼容；满足退出证据才删除 |

负责人以角色先定：DS 维护负责人、应用架构负责人、业务模块负责人、后端领域负责人；实名均待项目认领。评审人与实现者分开，业务语义由相应业务负责人确认。无人承担长期维护、证据不完整或两个场景不成立时，不提升成熟度。

### 6.2 初始目录（按共同契约分组，M1 拆为逐项登记）

本表“必需状态与允许扩展”“责任、例外与退出”中规范性要求为建议／目标；使用方和已有测试入口为静态事实，测试存在不等于本轮已执行。成熟度统一evidence-pending。

下表状态代号：I=默认/hover/focus/pressed/disabled/readOnly；A=加载/空/错误/重试/权限；W=校验/提交/成功/失败/结果未知；O=开闭/嵌套/焦点/键盘；V=0/缺失/未知/遮罩/精度。所有条目均受主题、长中文、窄屏、reduced motion 中适用项约束，不适用必须写理由。

| 层／公共入口或族 | 当前使用方／样例 | 必需状态与允许扩展 | 已有证据入口 | 责任、例外与退出 |
|---|---|---|---|---|
| Foundations：`tokens`、Icons | 全应用；主题/语义色成对样例待建 | 主题/密度/字体/对比；仅声明 Token | `foundation.test.tsx`、`icons/icons.test.tsx` | DS负责人待定；双JSON/CSS漂移待收敛 |
| Infrastructure：OverlayManager/Presence/FocusTrap/FloatingLayer | Modal/Drawer/菜单/Select；嵌套样例 | O；命名 preset/ref，非 Feature 直接组合许可 | `motion-dialog.test.tsx`、`floating-layers.test.tsx`、`FocusTrap.portal.test.tsx` | DS负责人待定；旧浮层只在替代证据后退出 |
| Infrastructure：ScrollbarsProvider/`ds-scrollarea` | Shell、DataTable、浮层、textarea | 双轴、嵌套、触控/滚轮、键盘、锁滚动 | `scrollbar-contract.test.ts`、scrollbars 几何测试 | DS负责人待定；不扩原生滚动条例外 |
| Primitives：Button/ButtonLink/Input/Textarea/FormField | 产品编辑、系统配置 | I/W；实际 variant、图标、hint/error、inline/stacked | `primitives.test.tsx`、`async-feedback-components.test.tsx` | DS负责人待定；禁旧 label 包装与伪 ds 控件 |
| Primitives：Select/MultiSelect/Combobox/Checkbox/Switch/SegmentedControl | 筛选、角色、货品组成 | I/O；受控值、选项、无结果/禁用；不猜业务 ID | `sharedFoundationsStage2.test.tsx`、选择/浮层测试 | DS负责人待定；独立搜索+选择复制需逐例判断 |
| Primitives：DatePicker | 销售筛选、价格日历、配置 | I/O/V；真实 `date/month/range/time`、范围精度和限制 | `DatePicker.test.tsx` | DS负责人待定；week 是范围精度，不是独立 mode；无 datetime 整体能力承诺 |
| Components：FilePicker | 出库、内容导入 | I/W；accept/multiple/required、summary/none、reset | `sharedFoundationsStage2.test.tsx`、`primitives.test.tsx`、导入测试 | DS负责人待定；选择文件不等于上传成功；保留同文件重试 |
| 值表达：MoneyText/PercentText/RatioText/QuantityText/DateText/StatusBadge | 产品、销量、对账、价格 | V；精度/单位/中性占比/趋势/遮罩、inline/soft | `foundation.test.tsx`、`StatusBadge.test.tsx` | DS格式+领域负责人；旧 locked 仅历史兼容，不引入锁月 |
| Components：DataTable/FilterBar | 销售异常、库存、产品清单 | A/I/O/V；columns、preferenceKey、savedViews、受控 sort/filter/selection 等 | `DataTable.test.tsx`、`TableViews.test.tsx`、偏好测试 | DS+App负责人；普通列表用它，两个编辑矩阵保留专项边界 |
| Components：Modal/Drawer/DetailDrawer/ConfirmDialog/PromptDialog | 编辑、导入、详情、确认 | O/W；公开 size、内容、footer、焦点 ref | overlay 与 motion-dialog 测试 | DS负责人；关闭不代表取消写入，业务决定可关闭条件 |
| Components：Popover/DropdownMenu/Tooltip/InfoTooltip | 表头、列设置、说明与菜单 | O/I；anchor、选项、名称；非模态浮层不强加全局 focus trap | `floating-layers.test.tsx`、overlay 测试 | DS负责人；无标签图标和悬停唯一入口须退出 |
| Feedback：notification/useNotification/acknowledgement | 全站保存与异常结果 | W/O；稳定ID、去重、update/dismiss/action | `feedback.test.tsx`、`feedbackAdapter.test.ts` | DS+App负责人；showToast/ToastProvider 是兼容别名 |
| Feedback：OperationNotification | 旧 React message state 调用方 | W；声明式桥接，不产生页内提示块 | `OperationNotification.tsx`、feedback 测试 | 拥有旧状态的业务负责人；事件反馈与持续条件分离后退出 |
| States：LoadingState/LoadingSkeleton/Progress/EmptyState/ErrorState/NoPermissionState/FeedbackNotice/ContextNote | 所有数据页 | A/W/V；语义tone、标签、恢复动作 | feedback/foundation/页面状态测试 | DS+Feature负责人；LoadingSkeleton 单独不能代表完整加载态 |
| Composition：Panel/Chip/Tabs/SectionNav/SectionHeader/ActionGroup/Disclosure/TruncatedText | 产品、配置、详情、帮助 | I/O；公开slot、label/meta/description；Disclosure内容卸载时值留业务层 | `sharedFoundationsStage2`、相关组件测试 | DS负责人；不因description可传就写重复说明 |
| Summary：SummaryPanel/SummaryRow/SummaryFact/KpiCard/KpiGroup | 销售总览、货品、产品、库存 | A/V；身份/总量、相关事实/来源、mask、精度 | `SummaryPanel.test.tsx`、`kpiGroup.test.tsx` | DS负责人；不强套编辑矩阵或导航 KPI |
| History/Chart：VersionTimeline/AuditLogTimeline/ChangeDiffPanel/EChart/LazyChart | 产品历史、审计、分析 | A/V；业务提供版本/差异/数据，DS管呈现 | EChart主题/惰性加载测试、页面测试 | DS+领域负责人；不重算历史、不从遮罩重构 tooltip |
| Action：OperationButton | 存在公共导出；具体调用清单 M1 补齐 | I/W；以实际实现为准，不假设通用取消/重试 | `OperationButton` 实现及调用测试待关联 | DS负责人；不能以公共导出证明生产覆盖 |
| Page Patterns：List/ObjectDetail/Analytics/Workflow/Settings | 当前调用数和组合方式 M1 逐路由登记 | A及适用W；header/summary/aside/sections/content等真实slot | `patterns/__tests__/pagePatterns.test.tsx` | DS+App负责人；没有路由/查询/业务状态所有权 |
| Shell：AppShell/Sidebar/PageHeader + AppNavigationAdapter | App/AuthenticatedShell | 路由、会话变化、权限投影、窄屏、返回焦点 | AppShell/Sidebar/PageHeader、app-routing 测试 | App与DS分责；不把旧全局月结栏当必须存在 |
| Business：ImportWizard/GoodsCorrectionWorkspace/SalesUnitFormControls | 销售导入、货品及产品校正 | A/W/V；领域输入/确认/恢复 | 各业务组件/页面测试 | 业务负责人；ImportWizard不等于所有导入统一引擎 |
| Business：DealerPricePanel/ProfitWaterfall/AttributionEditor/CommissionRuleEditor/PermissionMatrix | 报价、利润、归属、规则与权限 | A/W/V；领域口径和授权由业务/后端定义 | 对应组件及后端业务测试 | 领域负责人；preview/reserved能力不因共享而开放 |
| Business：AiInsightsPanel/RegionMap/sales-approval | 分析、地域、商务审批 | A/W/V；来源、覆盖、权限、结果未知 | 对应组件/Feature测试 | 业务负责人；不得继承外部项目的凭证或写入规则 |

样例最小要求：一个可操作的普通例、一个长中文/窄容器例、一个失败/恢复例、一个权限或遮罩例（适用时），以及相应 keyboard/reduced-motion 状态。组件样例证明局部契约；M3 两个独立任务证明组合契约，二者不互相替代。

## 7. 状态、反馈与领域值契约

### 7.1 按信息目的选择反馈

| 信息 | 统一机制 | 生命周期／恢复责任 |
|---|---|---|
| 短暂保存/复制/刷新结果 | `notification.*` / `useNotification`；API错误经 `app/feedbackAdapter` | 只在真实结果确定后成功；去重、自动关闭由DS；业务提供下一步 |
| 旧 message state 的操作结果 | `OperationNotification` | 临时迁移桥；不新增长期使用；不得再渲染页内成功大块 |
| 不可错过、需明确知晓的结果 | `acknowledgement.*` / AcknowledgementDialog | 不自动消失；当前关闭/ESC/背景等视作明确确认，不能作为法律签署或后端授权凭据 |
| 长操作或跨页完成 | `beginAppOperation` + update/dismiss | 稳定操作ID；导航不丢状态；实际进度不可伪造；会话变化清理敏感内容 |
| 常驻口径、来源覆盖、试算寿命 | `ContextNote` | 可见、安静、不重复播报；影响判断的限制不能藏在tooltip |
| 持续的可处理风险/异常 | `FeedbackNotice` | 条件存在期间保留；info/warning/error；含可执行恢复动作时紧邻问题 |
| 资源读取失败/加载/空 | ErrorState / LoadingState / EmptyState | 不互相替代；重试读可执行、最新请求胜出；没有记录不等于读取成功 |
| 字段错误 | FormField及对应控件 | `aria-invalid`与错误关联、聚焦首个错误、保留允许保留的输入；不是toast-only |
| 提交忙碌 | Button loading + Feature提交守卫 | 防重复；DS视觉禁用不替代后端并发/幂等校验 |

一般成功不要再确认一次；只有尚未解决的选择或实质后果使用 ConfirmDialog。无权限解释、未知覆盖、来源冲突、不可逆后果必须保留。技术错误号、审计 payload 与长来源明细可放 Disclosure，但不得借折叠绕过脱敏。

### 7.2 数据值与状态不可被视觉统一抹平

| 数据语义 | 必须保留的表达 | 禁止混同 |
|---|---|---|
| 真实0 | 显示0，按领域单位/精度 | 用0填缺失或未知 |
| 缺失/null | `—`并在影响判断时给缺失原因 | 当0参与合计/利润；无值当无权限 |
| 未知/来源不可用 | 明确“未核验/不可用/待确认”，提供来源或恢复 | 正常空态、成功、已完成 |
| 未授权字段 | 保留稳定形状的遮罩；后端不得返回真实值 | 仅CSS隐藏、tooltip泄漏、导出或审计读泄漏 |
| 部分数据/观察覆盖 | 保留范围、截止、未知应到仓库/业务日限制 | 将 observed 数据称为正式全仓日报；无记录称为已确认零出库 |
| 占比/比例/趋势 | 沿用当前领域单位和 RatioText/PercentText语义 | 将百分点、百分数和小数比例互换；给中性占比套涨跌颜色 |
| 成本/价格/利润/提成 | 沿用来源版本、币种、精度、授权与试算口径 | UI统一时重算业务、改版本生效规则、把经营估算称财务净利润 |
| 历史月结状态 | 展示历史记录/快照及其来源 | 禁写普通业务、创建锁月或反结账流程 |

产品与货品是独立业务身份；货品编号、组成产品数量、内部申请编号不能因统一“对象详情”而合并。认证仍只在当前文档或 SharedWorker 易失内存持有令牌；主题偏好、URL、样例和截图不能携带令牌或真实敏感数据。

## 8. 三维体验目标与任务验收

### 8.1 统一测量方法

M1 在相同代码、合成数据、角色、视口、主题、密度、网络条件和任务脚本下记录基线；变更前约定“改进/保持/不适用”与判定方式，不能看到结果后再改目标。收集：完成/失败、步骤与误操作、错误定位/恢复、焦点轨迹、请求与写入次数、上下文丢失、动效打断及布局跳动；计时记录样本数和环境，不用少量样本声称统计显著。

所有任务必须零新增权限/数据语义回归、零意外重复写入、零旧请求覆盖新结果、零未知结果假成功。体验目标可以是删除冗余中断、保持阅读位置、降低恢复步骤，不要求增加动画或减少每一种点击。若效果仅保持，明确写“保持”；若没有该能力，写“不适用”与来源，不为完成表格虚构能力。

### 8.2 控件交互验收

| 编号 | 验收动作 | 通过条件 |
|---|---|---|
| I01 输入方式 | 鼠标、Tab/Shift+Tab、Enter/Space、触控完成适用控件操作 | 必要动作可发现且有可访问名称；hover不是唯一入口；触控目标按现有规则 |
| I02 焦点 | 打开/关闭Modal、Drawer、菜单、日期选择；嵌套确认；触发器消失 | 初始焦点合理，模态约束焦点，非模态菜单按自身语义导航；关闭恢复触发器或安全替代点，无背景误操作 |
| I03 组件状态 | 默认、选中、只读、禁用、忙碌、失败逐态 | 文字/结构/图标表达语义，不能只靠颜色；禁用原因适用时可知；只读与禁用区别明确 |
| I04 中文输入 | 长中文标签/值、拼音组词Enter、连续录入、粘贴 | composing阶段不意外提交/跳步；校验不破坏输入；错误可定位；窄容器不遮住操作 |
| I05 会话/连续操作 | 快速开闭/重开、切身份/撤权、切筛选时延迟响应 | 旧浮层与旧账户数据不能复现；只接受当前请求；焦点和滚动锁正确释放 |
| I06 提交与恢复 | 双击/连续Enter、校验错、403/404/409/超时 | 一次有效提交；失败保留允许的输入；给出可执行恢复；不自动重试结果未知的写入 |

### 8.3 动效基线与目标

以下时长为当前 JSON/CSS 基线，非新设计数值。`UI_SYSTEM_CONTRACT.md` 中不一致数值见 C03。组件选择现有 preset；业务不能等待动画结束才请求或显示已经确定的结果。

| 类型 | 当前基线 | 目的与验收 |
|---|---|---|
| 控件/hover | control 90ms，fast 120ms | 解释按下/选中/焦点，不移动布局；连续点击最终状态一致 |
| 菜单/Popover/选择浮层 | enter 140ms / exit 100ms | 定位完成再显示；快速退出重开不闪旧坐标，不延后键盘操作 |
| Modal/确认 | overlay 160ms / 120ms，scale 0.985→1 | 空间层次与背景关系；关闭保持exit presence；不得丢焦点或残留body锁 |
| Drawer | 200ms / 160ms | 保留来源清单上下文；快速重开可打断关闭，不等退出完成才开始读取 |
| 反馈 | feedback 160ms；具体退出受preset控制 | 传达结果，不延迟真实成功；去重与结束计时不制造重复播报 |
| 页面进入 | route 240ms，当前opacity-only | 路由切换无退出等待；普通筛选/刷新不能重播整页动画或重置阅读位置 |
| 加载 | spinner 800ms / skeleton 1200ms | 表达进行中，不伪造完成百分比；减弱动效时静态标签/进度仍可理解 |

系统 `prefers-reduced-motion` 与账号 `data-reduce-motion` 均须测试；关闭动画后不失去状态、焦点或成功/错误提示。退出计时、requestAnimationFrame、ResizeObserver 的清理与业务 request 的取消分开：取消动画只结束视觉生命周期；AbortController 停止读等待不证明服务端取消；业务写入取消必须有独立后端契约，本迁移不新增。

### 8.4 真实任务矩阵

以下为 M1 基线与 M3 候选任务，属于可验收目标，不宣称已跑通。每个目标均对三维给出判定；执行时保存基线值、目标值、实际值和失败证据。

| 任务与范围 | 控件交互 | 动效 | 完整任务体验 |
|---|---|---|---|
| T01 销售异常：`/sales/exceptions`→筛选→结果→详情→来源修复→返回 | **保持**已实现键盘与最新请求；**改进**M1证实的错误定位/焦点缺口 | **保持**抽屉空间关系；**改进**如实证存在的刷新跳动与快速重开干扰 | **保持**URL筛选、page、exceptionId和返回后最新状态；**改进**缺失的滚动/排序恢复，须先核实页面是否有对应能力 |
| T02 产品资料：`/products`→详情/编辑→校验→修正→保存/失败 | **改进**字段错误定位、长中文/IME连续录入中证实的缺口；**保持**值、权限、矩阵能力 | **保持**现有弹层/反馈基线；不加逐字段/逐行动画 | **保持**成功回读和允许的输入；**改进**基线证实的离开/返回丢上下文。产品筛选当前多为本地state，不能先声称已URL恢复 |
| T03 出库：`/sales/volume?import=1`→选择→模板/匹配→检查→确认→结果→冲突来源修复 | **保持**FilePicker、检查/确认独立、防重复、权限；**改进**证实的错误行定位与键盘恢复 | **保持**步骤/浮层连续性；进度真假与reduced motion必须可辨 | **保持**batchId服务端恢复和不确定确认回读；**改进**修复返回若仍丢范围/焦点。模板映射以服务端当前模板为准，不发明每次上传都要重映射 |
| T04 价格日历：`/sales/quotes/calendar` 查看→改规则→切店铺→试算→保存→冲突/刷新/离开 | **保持**多店铺草稿、校验、预览竞态保护；**改进**M1证实的键盘/窄容器可用性 | **保持**阅读位置和原位更新；**改进**重复刷新/切换的无意义过渡 | **保持**409留草稿、版本与放弃确认；**改进**有证据的恢复中断。不把现有内存草稿升级为自动保存/持久化 |
| T05 成本/价格专业矩阵：产品详情的两表 | **保持**公式/精度/连续录入；**改进**证实的焦点、错误与滚动障碍 | **不适用**逐格/逐行动画：会干扰录入；**保持**必要反馈 | **保持**专业工作流与权限；只有第二独立场景成立才提取业务矩阵，不强套DataTable |
| T06 reserved/preview入口 | **保持**导航、权限原因、占位/实际活跃组件状态 | **不适用**尚未存在的业务流程动画 | **不适用**未开放写流程；preview实际激活部分按同样状态矩阵，不能计为released完成 |

任务定位证据：T01 `SalesExceptionPage.tsx:24–78,85–209,223–302`；T02 `ProductDetailPage.tsx:2669–2674,4421–4550`；T03 `OutboundImportPage.tsx:928–999,1290–1445` 和 `OutboundImportConflictPage.tsx:398–425,543–563`；T04 `PriceCalendarPage.tsx:22–143` / `usePriceCalendar.ts:20–71`。文件链接汇集于第 13 节。

### 8.5 页面状态恢复合同

M1 对每条路由逐项填写下表，不统一假设所有状态都进 URL。URL 不存敏感值、文件字节、凭据或完整草稿；浏览器历史、内存、偏好存储和服务器批次是不同寿命。

| 状态 | 所有者与既有例子 | 必验边界 |
|---|---|---|
| 筛选/排序/分页 | Feature定义schema与默认值；T01已有URL筛选/页码；DataTable布局排序可能在偏好中 | 刷新/前后退回到可解释状态；非法参数安全归一；筛选改变后页码规则明确；无该能力标N/A |
| 选中对象/详情Tab | Feature对象ID、App路由/return context；T01 exceptionId | 记录404、已解决/归档、撤权：解释原因并可返回；不能显示旧详情当新结果 |
| 列宽/顺序/可见性/冻结/视图 | DataTable + App TablePreferenceAdapter | 个人优先、系统默认、版本冲突、旧列key兼容；改筛选不重置用户列布局 |
| 滚动/焦点 | 滚动容器由DS；恢复时机与对象由Feature/App | 详情返回恢复来源锚点/位置；记录失效回到近邻或清单标题；一般刷新不跳顶部；本轮未证明全页已做到 |
| 草稿/未保存离开 | Feature状态；既有useNavigationGuard/useUnsavedChangesWarning | 取消离开保输入；确认放弃才清理；刷新/browser beforeunload行为据实标注；不承诺浏览器保证自定义提示 |
| 导入恢复 | 服务端批次与URL batchId；非文件input本身持久化 | 首次/刷新/重开读取最新批次；确认响应丢失先查询事实；原件不可用提供真实恢复入口 |
| 权限与会话 | App身份和后端有效权限 | 页面/字段/操作变更逐层处理；旧请求无效；不缓存前身份敏感值或因布局保留而泄漏 |

只验真实存在的功能。自动保存、撤销、批量业务写入、持久化草稿、可取消写入均需单独业务/后端授权及事务、审计、并发语义，不作为统一体验默认交付。

## 9. 专业表达与有界例外

每个任务组只有明确的主要动作，支持动作按当前 ActionGroup 顺序排列；同层页面导航由 Sidebar 承担，局部视图用Tabs/SegmentedControl。减少重复标题、范围、成功提示和实现说明，必要来源凭证、覆盖风险、权限原因、后果及恢复动作不减少。业务标识可直接显示；数据库ID、诊断枚举和内部错误码按需查看，不拿技术细节充当可信度说明。

普通业务清单使用 DataTable；产品成本/价格矩阵继续保留两个表格的有界例外。目录必须写清文件、表格数量、责任人、独特任务（连续输入、公式/版本/精度）、现有约束、回归与退出条件。新增第三张表或第二个真实业务页面需要先评估 Business Component；抽取仍须证明键盘、校验、权限、加载和窄屏。不得通过修改检查器白名单扩大范围，也不得为统一DOM破坏专业录入。

例外退出以替代组件完成同一任务、原调用方迁移、数据/行为与体验回归通过、旧入口无生产调用为准。若独特性长期成立，可经明确复核保留边界；“例外归零”不是压倒业务正确性的指标。

## 10. M0–M5 路线、门槛与停止条件

| 阶段 | 交付物与工作 | 进入／退出门槛 | 失败时与授权边界 |
|---|---|---|---|
| **M0 契约** | 当前事实/冲突、官方转译、职责/Token/组件治理、体验目标、路线与待确认决策 | 有源码定位、官方来源及日期；事实/建议/未知分开；文档链接与项目检查结果如实记录；用户可逐项确认 | 只文档；发现实现缺口不顺手修代码；M0当时未授权提交，收尾追加授权仅限指定文档的本地提交，不推送部署 |
| **M1 全量基线与目录** | 按routes+动态路由+重定向+角色/visiblePages/能力条件建立页面状态表；公共导出/调用方/CSS覆写/例外/测试目录；T01–T06三维同条件基线 | M1文档范围已获确认；真实运行前先解决C08库名/fixture冲突，由本任务执行者启动并登记本任务隔离运行时，核实Docker daemon和PostgreSQL可用、回环端口可监听，必要时申请沙箱本机监听放行；每项有owner或待定、状态、证据与N/A理由；先约定目标；released/preview/reserved分开，无未核实“已上线”声明 | M0开始时无Docker daemon；M1已完成C08确认、任务隔离服务与正式API合成样例，并采样T01–T06主要真实路径，验收服务已停止、样例卷与备份保留。三维完整状态矩阵、B01–B07及0漏洞门禁仍未完成，不能称M1完成，详见M1索引。未验证项明确列出；缺第二场景不抽象；不以调研名义迁移业务 |
| **M2 基础兼容演进** | 只解决证实的Token来源、生成同步、公共接口、样式/焦点/动效基础缺口；勘误活规范 | M1基线和D01–D04确认；旧变量/API/偏好兼容；计算样式及真实调用方无回归；聚焦+全门禁+受影响本地旅程+独立评审 | 每批可回退，不能借Token收敛改品牌或业务；若广泛视觉漂移，停止本批，保留旧入口 |
| **M3 完整任务样板** | 建议先T01销售异常端到端，再以独立清单/详情场景验证共享边界；另覆盖T02编辑、T03导入、T04复杂工作区 | 控件/动效/任务三维均按目标验收；真实API和合成数据；失败恢复、未知写入、权限、刷新/前后退有证据；共享能力至少两个独立适配与移除试验 | 第二适配不成立即保持局部；不能将同一导入的两入口当独立模式；M3通过不等于获准全站迁移 |
| **M4 模式收敛** | 只推广M3证实的不变量；回收重复覆写/布局/反馈；逐项退出兼容桥与确定可替代例外 | 每项有两个长期场景、公共扩展边界、调用方清单、迁移/回退记录；完整旅程不退化 | 发现业务分支或开关堆积，退回业务层；不为了统一逼专业矩阵使用普通清单 |
| **M5 全范围推广** | 按风险和调用面分批迁移全部已确认范围；更新目录/样例/成熟度；处理剩余例外 | 每批全门禁、必要本地验收、独立评审；只有满足证据者stable；released/preview/reserved各按真实开放范围验收；无不可解释的回归 | 迁移、提交、推送、部署分别按明确授权；发布另遵当前备份/版本/回滚/独立线上核验，无自动生产许可 |

不预先给未经基线支持的工期或百分比。阶段完成以证据为准，不能把文件/组件数量当体验指标。样板选择优先真实高频、明确失败恢复、可控影响范围；不是先迁所有高风险财务页面。完整任务样板与两个独立场景验证需要组合安排，不要求在 M2 一次完成。

每批兼容记录包含：输入基线、变更公共接口/Token、使用方、迁移状态、旧入口是否还活跃、证据、阻断缺陷、回退步骤。代码回退使用正常Git提交，不删除数据库/业务记录；不得为了回退组件抹掉已产生的业务事实。

## 11. 工程门禁与体验放行

### 11.1 保留现有门禁，补真实缺口

现有 `verify-architecture` 检查导入方向、Express泄漏和循环；`verify-ui-contract` 检查可机械识别的私有控件、深导入、CSS和限定表格例外。二者不能证明中文文案质量、焦点正确、权限完整、业务数据齐全或Token全面同步。未来新增规则只针对可确定验证的不变量，不能修改脚本来放行具体违规。

拟新增门禁（须实施授权）：Token 全映射/产物差异、公共API变更及兼容记录、登记的私有视觉覆写不得新增、可执行组件状态样例与适用测试。复杂任务不使用“有snapshot=已验收”的判定。未确认的影子计划只作观察，不能跳过既有检查。

每次获准代码/配置/行为变更先跑聚焦回归，再 `bash scripts/check-all.sh` 完成架构、UI、前后端 typecheck/test/build/lint、浏览器金丝雀与零漏洞审计；同代码的记录复用仅按现有脚本核验，不自行认定缓存有效。Critical/High/Medium修复补最小回归，独立评审由全新上下文评审者完成。

### 11.2 不同证据分别证明什么

| 证据 | 能证明 | 不能替代 |
|---|---|---|
| 静态扫描/类型 | 可识别代码约束、类型、依赖图 | 用户实际完成任务、视觉、一切业务语义 |
| 组件/页面单测 | 给定fixture与事件下的渲染/状态契约 | 真实布局、操作系统输入法、读屏器、实际数据库 |
| 浏览器金丝雀 | 当前 `frontend/playwright.config.ts` 的Chromium + mock API：登录/会话及指定交互 | PostgreSQL、后端RBAC、真实导入与全页面验收 |
| 后端PostgreSQL自动测试 | 隔离测试库上的HTTP/workflow/事务/权限 | 前端焦点、真实业务角色旅程和生产状态 |
| 本地真实旅程 | 隔离数据库与正式API、真实前端下的特定角色/数据/步骤 | 未覆盖状态、真实用户生产数据、线上部署 |
| 线上独立核验 | 已授权发布的精确组件版本、健康、资源与指定行为 | 未跑过的全量任务；本轮不执行 |

M1/M3真实验收必须核实隔离环境、代码版本、配置和服务归属。只启动缺失服务，fixture显式默认关闭、合成数据经正式授权API，保留可供复查的样例。用户验收页面需真实登录API建立会话，首次、刷新、重开直接进入业务页；自动化登录金丝雀仍用手动登录模式。交付记录包含验收时URL、健康、角色、样例名/ID、检查路径、操作证据及限制。

默认停止本任务启动的服务并确认端口释放；复用服务/用户浏览器不关闭，数据库样例与备份保留。停服地址明确为“验收时地址”并给重启方式；若无法完成真实旅程，不能声称对应实施完成。当前 M0 无业务运行改动，因此未创建这些样例，不用 mock 金丝雀充当真实验收。

## 12. 待确认决策

| ID | 推荐选择 | 成立条件／确认后下一步 |
|---|---|---|
| D01 架构与边界（已确认） | 保留八类逻辑职责和现有目录；优先复用Adapter；不引入第三方组件体系 | 确认本文职责与业务排除项；M1逐调用方登记，M2按真实缺口扩接口 |
| D02 Token权威（已确认） | 校正JSON至实际表现，保留并同步CSS断言；分批推进唯一数值输入目标 | M2批次1a仅校正pageTitle=22px/600、三档cellPaddingX=14/10/8px，登记全部映射并检查漂移；不生成CSS，不改实际渲染，不弱化断言 |
| D03 样式与扩展（已确认） | Feature控制容器布局；内部视觉归DS，通过明确variant/slot/Token扩展 | 先分类既有覆写并提供替代能力，再退出；不扩大扫描例外 |
| D04 文档收敛（本轮已授权） | 已勘误活UI契约的锁月、Token来源、dialog时长及历史状态描述；历史文件不改 | 当前业务规则已明确，无需重新决定是否锁月；本轮仅活UI契约勘误，历史冲突由本文索引承接 |
| D05 基线与样板（已确认M1范围） | M1全量目录；M3优先T01，再独立清单适配及T02/T03/T04 | 确认具体页面、角色、数据和体验目标；第二场景不足则不共享；库名/fixture冲突先解决 |
| D06 成熟度与维护（已确认） | 按基础/原语/任务不同门槛评定，现有组件先evidence-pending | 指定DS、App、业务和后端负责人；M1补完整证据与例外退出人 |
| D07 当前批次授权 | M2批次1a已获专项授权：消费者清单、指定校值、映射、漂移校验与最小测试、六组合零变化验收、全门禁及冻结diff后的全新上下文独立评审 | Owner为“DS 维护负责人（待定，本轮由实现者代记，M2 结束前实名）”；不授权其余M2–M5实现、CSS生成、业务/依赖/B01–B07改动、提交、推送、部署或正式数据变更 |

### D02 漂移处理方案（已确认校正JSON至实际值）

“JSON为唯一输入”和“首次保持当前表现”在当前漂移下不能同时靠直接生成实现：standard横向内边距会从10px变16px，并违反现成CSS断言。必须先明确哪一组值代表兼容基线。

| 方案 | 处理与依据 | 代价／准入 |
|---|---|---|
| **推荐：校正JSON至实际值** | 三档cellPaddingX改为14/10/8；pageTitle需在全量TS消费者清单核实后将实际角色映射到22/600。dialog已在JSON/CSS为160/120，仅勘误活文档。保留现有CSS断言并补未来生成一致性验证 | JSON消费者可能观察到值变化，必须先逐项核实使用语义；不能只因CSS占多数就改所有值。完成后同一值只写一处，符合长期唯一输入目标 |
| 显式兼容override表 | JSON原值保留为有实际消费者证据的旧设计角色；对现有CSS输出列出14/10/8及22/600等准确override、理由、owner、消费者、退出条件 | 此时权威是“JSON＋受控兼容表”的整体，不能声称JSON独自唯一输入；禁止在CSS再手写第三份值。仅当JSON旧值确实承担不可立即迁移的职责才采用 |

用户已确认第一种，并单独授权M2批次1a。现有CSS、消费路径与硬断言共同给出了当前视觉兼容基线；目前没有证明16/16/12是必须保留的业务能力。[消费者清单](m1-20261022/m2-1a-consumers.md)按修改前基线记录静态证据；本批同时更新运行JSON与文档镜像，保留CSS原字节、保留standard=10px硬断言并补足五处映射断言。其余历史JSON和CSS-only差异先冻结登记，不借机校正。任何可见差异须立即回退本批实现并记录；最终结果见[M2批次1a验收记录](m1-20261022/m2-1a-results.md)。

## 13. M0证据登记与M1增量记录

### 13.1 代码定位索引

| 证据组 | 可复查入口 |
|---|---|
| 公共接口/职责 | [DS根入口](../../frontend/src/design-system/index.ts)、[导航接口](../../frontend/src/design-system/layout/AppShell/AppNavigation.ts)、[表格偏好接口](../../frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts)、[生产偏好Adapter](../../frontend/src/app/tablePreferenceAdapter.ts)、[App装配](../../frontend/src/App.tsx) |
| Token与生成缺口 | [运行时JSON](../../frontend/src/design-system/tokens/tokens.json)、[CSS](../../frontend/src/design-system/tokens/tokens.css)、[TS](../../frontend/src/design-system/tokens/tokens.ts)、[文档副本](tokens.json)、[foundation回归](../../frontend/src/design-system/__tests__/foundation.test.tsx)、[旧Token说明](02-design-tokens.md) |
| 清单与来源返回 | [销售异常页](../../frontend/src/features/sales-ops/SalesExceptionPage.tsx)、[页面测试](../../frontend/src/features/sales-ops/SalesExceptionPage.test.tsx)、[导航上下文](../../frontend/src/lib/navigation/appNavigation.ts) |
| 编辑与矩阵 | [产品页](../../frontend/src/features/product/ProductDetailPage.tsx)、[产品页测试](../../frontend/src/features/product/ProductDetailPage.test.tsx)、[价格日历](../../frontend/src/features/price-calendar/PriceCalendarPage.tsx)、[日历控制器](../../frontend/src/features/price-calendar/usePriceCalendar.ts)、[冲突/竞态测试](../../frontend/src/features/price-calendar/usePriceCalendar.test.tsx) |
| 导入与恢复 | [出库导入](../../frontend/src/features/inventory/OutboundImportPage.tsx)、[冲突修复](../../frontend/src/features/inventory/OutboundImportConflictPage.tsx)、[恢复测试](../../frontend/src/features/inventory/OutboundImportRecovery.test.tsx)、[覆盖说明](../../frontend/src/features/inventory/OutboundCoveragePanel.tsx) |
| 月结现行合同 | [后端HTTP](../../backend/src/app.ts)、[归属回归](../../backend/tests/sales-attribution.test.ts)、[重聚合回归](../../backend/tests/sales-order-reaggregation.test.ts)、[日历回归](../../backend/tests/price-calendar.test.ts)、[前端锁月错误兜底守卫](../../frontend/src/api/__tests__/errorGuidance.test.ts)（15–19行） |
| 门禁与浏览器 | [UI扫描](../../scripts/verify-ui-contract.mjs)、[架构扫描](../../scripts/verify-architecture.mjs)、[check-all](../../scripts/check-all.mjs)、[Playwright配置](../../frontend/playwright.config.ts)、[本地验收规范](../development-standards.md) |

### 13.2 M0执行记录（历史结果，不覆盖M1现状）

- 静态：本轮 `node scripts/verify-ui-contract.mjs` 通过，424 个生产前端文件，1 项有界例外；`node scripts/verify-architecture.mjs` 通过，505 个生产源码文件，0 项架构例外。
- Token：本轮比较两份JSON字节相等；只读比较复现三档横向内边距、标题角色以及motion常量/说明差异。不能据此声称其余所有值均同步。
- 独立评审：评审者自述以全新上下文只读核查源码、权限/业务边界、官方转译与43个本地链接，未发现阻断M0交付的问题；原报告为 `/private/tmp/cogentia-ds-contract-review.md`，其链接检查命令未附于报告。主任务随后以Node提取Markdown本地链接并逐个 `fs.existsSync(path.resolve(...))` 复核，结果 `{localLinks:43,missing:[]}`；本次用户独立复核也确认43个链接全可解析。提出的标题角色漂移已补记。评审未替代运行验收。
- 全门禁：实际执行 `bash scripts/check-all.sh`，约431秒后以失败结束；21个阶段通过、3个阶段失败。通过范围包括架构/UI检查及其回归、后端typecheck、验证器/缓存/备份/部分发布脚本测试；其中check-all自身回归28/28。原始记录保留在 `output/verification/2026-10-22T08-51-39.937Z-8323/` 的 `timings.json` 与各阶段日志。
- 环境失败：后端测试的PostgreSQL globalSetup无法执行Docker `container ls`，本机Colima socket不存在，因此未跑业务测试；独立审阅当时还确认5432无监听且未装postgres。M1启动责任由本任务执行者承担；本机监听若遭EPERM需沙箱放行，不能以mock替代；前置未解决仅交付静态基线。其后本任务已成功启动Colima并确认旧PG健康，C08已由用户确认，当前结果见13.3。根目录首次审计因代理连接 `EPERM` 失败；发布验证回归因本机监听 `EPERM` 失败。允许本机监听后单独复测 `node --test scripts/release-verify.test.mjs` 为7/7通过，日志为 `release-verify-network-enabled.log`。这不改写原全门禁失败记录。
- 未执行项：依赖失败使其余后续脚本、前端typecheck/test/build/lint/e2e、后端build/lint及全门禁内的后续审计未执行。单独补充的联网审计见下表。没有完整绿色收据，不能把本轮文档核查当作发布资格。
- 本地真实交互／业务API：本轮未执行，未创建验收数据；属于M1/M3后续范围。未验证全部主题密度、IME、读屏器、真实触控、全部滚动与返回位置。
- 线上：未访问生产验证、未部署；本文的released仅为源码声明。
- M0当时工作区与资源（非M1最终状态）：当时改动仅本文和README索引；未改代码、依赖声明或锁定版本，未改正式数据，未提交/推送/部署。门禁按既有锁文件重建了本地node_modules；未启动Colima或业务预览服务、未创建数据库/验收数据。检查进程已退出，运行锁已释放，合成回归的临时HTTP服务已正常关闭；检查日志与临时研究材料保留以供复查。

本轮额外执行根目录、frontend、backend的只读联网 `npm-audit.mjs`，均返回有效报告且退出码为1。以下为**npm按受影响包统计的报告结果**，跨目录可能重复，不是已证实的独立可利用漏洞数量：

| 依赖域 | 报告结果 | 受影响包／证据 |
|---|---|---|
| 根目录 | 高危2，中危0 | `follow-redirects`、`nx`；`root-audit-network-summary.json` 为命令结果摘要（非完整原始JSON），包含公告链接 |
| frontend | 高危1，中危2 | `vite`、`vitest`、`@vitest/mocker`；完整报告 `frontend-audit-network.json` |
| backend | 高危2，中危3 | `@modelcontextprotocol/sdk`、`vite`、`vitest`、`@vitest/mocker`、`hono`；完整报告 `backend-audit-network.json` |

上述文件均在同一验证输出目录。零漏洞门禁未满足；本轮未分析每项在项目中的可利用性，也未升级依赖或使用audit fix。修复需作为单独确认范围处理，并遵循依赖变更后的全量检查要求；不能由设计系统文档授权隐式带入。

### 13.3 M1增量结果

M1的页面、组件/调用方/样式/测试目录、环境与真实旅程证据，集中维护于 [M1基线索引](m1-20261022/README.md)。该索引保留M1时点的证据与限制；新增M2批次1a见[验收记录](m1-20261022/m2-1a-results.md)。M1完成状态仍以M1实测覆盖、剩余阻塞与当次check-all结果为准，不能把本批局部零变化验收扩展为M1完整通过。

## 14. 官方参考转译与核查记录

以下链接均为官方来源，核查日期均为 **2026-10-22（Asia/Shanghai）**。Carbon 已有部分旧路径重定向，表中采用本次读取后的页面路径。Ant Design 组件页显示版本为 **6.6.7**，这是网页资料版本，不是 Cogentia 的依赖版本。表中“原则”概括官方资料；“采用方式/验收”是 Cogentia 建议，不是对官方组件或当前产品的运行保证。

### 14.1 参考转译表

| 官方来源及核查日期 | 官方原则 | Cogentia 当前问题 | 采用方式（建议） | 不采用／调整及理由 | 对应验收 |
|---|---|---|---|---|---|
| [Carbon Themes](https://www.carbondesignsystem.com/building-blocks/foundations/themes/overview)、[Color overview](https://www.carbondesignsystem.com/building-blocks/foundations/color/overview)、[Color guidelines](https://www.carbondesignsystem.com/building-blocks/foundations/color/guidelines)；2026-10-22 | 同一角色通过主题映射到不同值；颜色按表面、文字、状态、焦点等职责组织 | 旧红色说明与现蓝灰运行值冲突，部分CSS独立值未同步 | 按基础/语义/组件三级登记，跨主题保持角色意义 | 不复制IBM配色、主题名或其层级视觉；保留Cogentia品牌和CSS变量 | D02、M2全映射；双主题实际背景对比、hover/disabled/focus成对检查 |
| [Ant Customize Theme](https://ant.design/docs/react/customize-theme/)；2026-10-22 | Seed/Map/Alias和组件Token分层；可组合明暗/紧凑主题，有motion开关，静态方法存在上下文边界 | Token多处手写；主题与通知可能跨portal/Provider | 采用分层思想；明确派生关系与Provider装配，把motion TS也纳入同源 | 不安装CSS-in-JS或照抄算法；主题不能只替换主色；关闭motion还需焦点与任务证据 | Token重复生成无差异；主题切换通知/浮层一致；reduced motion下T01–T04可完成 |
| [Carbon Typography overview](https://www.carbondesignsystem.com/building-blocks/foundations/typography/overview)、[Type sets](https://www.carbondesignsystem.com/building-blocks/foundations/typography/type-sets)、[Ant Font](https://ant.design/docs/spec/font/)、[Colors](https://ant.design/docs/spec/colors/)；2026-10-22 | 任务型与表达型排版有区别；字体、层级和语义颜色服务可读性 | 长中文/数字/密度与旧字号说明可能冲突 | 保留中文优先字体栈、13/14px正文与数字对齐；以分组减少拥挤 | 不照搬IBM Plex、Ant默认字体、英文行距或展示型字号；颜色不替代文字 | I03/I04；长中文、fallback、200%缩放、遮罩和金额对齐；双主题对比 |
| [Carbon Data table guidelines](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines)、[Accessibility](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/accessibility)、[Ant Table](https://ant.design/components/table/)；2026-10-22 | 表格结构、工具栏、选择/批量操作与密度协同；排序和行内操作键盘可达；受控选择与排序筛选需明确 | DataTable广泛使用；密度JSON/CSS漂移；选择生命周期因页面而异 | 保留现有DataTable、稳定rowKey和受控状态；每页声明选择范围与筛选变更策略 | 不照搬Carbon最小24px行高；Ant保留selected key不证明业务有效；不因此新增批量写入 | I01/I03/I06；现有选择切页/筛选/权限变化；列设置和冻结布局；T01返回上下文 |
| [Carbon Filtering](https://www.carbondesignsystem.com/building-blocks/core/patterns/filtering)；2026-10-22 | 筛选类型和组合方式由任务决定 | FilterBar、DataTable本地/服务端筛选与URL状态不能混同 | 明确草拟/已应用值、instant/apply、搜索Enter、分页重置和恢复 | 不统一要求所有过滤即时请求；不把局部筛选误作全量后端查询；IME组词不触发提交 | I04/I05、T01；快速改条件只接最新结果，返回保留已应用条件 |
| [Carbon Dialogs](https://www.carbondesignsystem.com/building-blocks/core/patterns/dialogs)、[Modal guidelines](https://www.carbondesignsystem.com/building-blocks/core/components/modal/guidelines)、[Ant Drawer](https://ant.design/components/drawer/)；2026-10-22 | 载体应适合任务复杂度；模态内提交/失败反馈清楚；Drawer提供就地上下文及生命周期API | 导入映射、长详情、二维工作区不能压进小确认框 | 保留当前md/lg/workspace、DetailDrawer容器查询；选择载体依据任务和恢复路径 | Carbon对复杂表格dialog的谨慎不等于禁用已验证workspace；不把所有详情改成抽屉，不照搬Ant销毁参数 | T02–T05；长标题、二维滚动、页头/底部动作、直达/返回/刷新；现有能力无损 |
| [Carbon Forms](https://www.carbondesignsystem.com/building-blocks/core/patterns/forms)、[Ant Form](https://ant.design/components/form/)；2026-10-22 | 表单组织与内联错误；失败定位字段；客户端与服务端失败分别处理；Ant提供校验与字段保留API | 当前各Feature拥有校验/草稿；统一控件不能自动形成统一失败恢复 | 复用FormField；提交失败留允许输入，定位首错，服务端错误映射到业务字段 | 不把Ant preserve当离开/刷新持久化；失焦校验需适合中文IME；金额最终校验仍后端 | T02/T04、I04/I06；错误→修正→保存→回读，409/403/网络失败各有恢复 |
| [Carbon Modal accessibility](https://www.carbondesignsystem.com/building-blocks/core/components/modal/accessibility)、[Ant Modal](https://ant.design/components/modal/)；2026-10-22 | 模态取焦/约束/关闭恢复；危险决定应避免初始焦点直接落在破坏性操作；关闭回调不是业务结果 | 现有确认、acknowledgement与编辑浮层目的不同 | 分清“作决定”和“知晓结果”；危险确认优先安全动作作为候选，按具体业务测试 | 不把所有确认统一聚焦取消；acknowledgement当前默认确认有其用途；未保存保护由Feature+导航guard拥有 | I02、T02/T04；关闭/ESC/背景/后退逐途径验证，不丢输入，不把退出动画当写入取消 |
| [Carbon Popover accessibility](https://www.carbondesignsystem.com/building-blocks/core/components/popover/accessibility)、[Menu accessibility](https://www.carbondesignsystem.com/building-blocks/core/components/menu/accessibility)、[Ant Popover](https://ant.design/components/popover/)、[Dropdown](https://ant.design/components/dropdown/)、[Menu](https://ant.design/components/menu/)；2026-10-22 | 各浮层有不同触发/焦点/键盘语义；Ant Popover默认hover需额外考虑focus | 已有浮层基建，但不能由静态扫描证明嵌套/焦点和触控 | 复用OverlayManager/FocusTrap/FloatingLayer；必要帮助hover+focus+tap；菜单方向键、ESC和返回焦点统一 | 不把非模态Popover全局trap；不假定外部默认值保证键盘可达；不新增页面级portal | I01/I02/I05；嵌套只顶层关闭、trigger失效备用焦点、滚动定位不剪裁 |
| [Carbon Loading](https://www.carbondesignsystem.com/building-blocks/core/patterns/loading)、[Ant Skeleton](https://ant.design/components/skeleton/)、[Spin](https://ant.design/components/spin/)；2026-10-22 | 结构占位、区域进行中和进度用途不同 | 禁用控件、空表和裸骨架不能表达完整读取状态 | 按资源范围用LoadingState/Progress/Button loading，稳定布局，已有数据刷新保留阅读位置 | 不制造假进度；不将骨架结束当后台完成；不为常规刷新重播整页动画 | I05、motion表、T01/T03/T04；慢网/失败/减弱动效仍有状态标签 |
| [Carbon Empty states](https://www.carbondesignsystem.com/building-blocks/core/patterns/empty-states)、[Ant Empty](https://ant.design/components/empty/)、[Result](https://ant.design/components/result/)；2026-10-22 | 空态须说明原因和下一步；结果页可表达不同结果类型 | Cogentia有真实0、缺失、未知覆盖、无权限与读取失败 | 由业务确定状态，DS按第7节呈现；保留覆盖口径和恢复入口 | 不把Result403作为授权；不把无记录认定零出库；不由组件补数据/改口径 | V状态全集、T01/T03；失败不当空、未知不当0、字段与页面权限分别验证 |
| [Carbon Notifications](https://www.carbondesignsystem.com/building-blocks/core/patterns/notifications)、[Ant Notification](https://ant.design/components/notification/)；2026-10-22 | 信息严重度、持续时间和中断程度应匹配；可用稳定key更新通知 | 项目已有短结果、必须知晓、持续条件、字段/资源错误，但旧message状态混用 | 沿用notification、acknowledgement、OperationNotification桥和FeedbackNotice；API错误经app归一 | 不复制Ant位置选项或允许业务自定role；不让成功提示占常驻页面，也不把风险压成短toast | 第7节；通知去重、稳定ID、长操作完成、会话清理、错误位置与动作 |
| [Carbon Motion](https://www.carbondesignsystem.com/building-blocks/foundations/motion/overview)、[Ant Motion](https://ant.design/docs/spec/motion/)；2026-10-22 | 动效解释变化，任务型与表现型有区别，进入/退出有节奏；页面协调需产品负责 | JSON/CSS、TS与文档时长存在不同维护点；快速重开/刷新连续性待真实验证 | 沿用当前motion Token与Presence；定义进入、退出、原位更新、打断、快速重开与reduced motion | 不照搬曲线和时长；不增加动效库；两套官方都不能保证Cogentia取消/重开状态机 | I05及第8.3节；连续开闭10次无残留锁/遮罩/错焦，减少动效仍能完成任务 |
| [Carbon Component checklist](https://www.carbondesignsystem.com/getting-started/contributing/component-checklist)、[Contributing](https://www.carbondesignsystem.com/getting-started/contributing/overview)、[Ant Contributing](https://ant.design/docs/react/contributing/)；2026-10-22 | 成熟度需要设计、代码、文档、样例与测试；API变更需讨论、回归与CI，已发布标签不保证满足新标准 | 当前旧验收报告和调用数量不能证明全状态覆盖；未有统一目录 | 采用第6节按层分级的成熟度、owner、状态样例、真实旅程与弃用记录 | 不照搬Carbon阶段名或强装Storybook；两真实独立业务适配和移除试验是Cogentia新增共享任务门槛 | M1目录、M3独立场景、M4退出；stable无无主项，无未解决阻断问题 |

### 14.2 研究结论的限制

官方页面已深入到组件、无障碍、模式与贡献规范，不只是首页。资料支持架构与交互原则的比较，**不提供 Cogentia 的通用未保存离开、跨页选择权限、服务端取消写入、结果未知自动恢复或快速重开保证**。这些要求来自项目业务安全与现有实现的结合，必须由自有代码和实际旅程证明。

本轮未亲自在官方交互demo中执行键盘或读屏器测试；官方页面写明的支持和测试状态按资料引用，不能转述为本轮浏览器实测。后续若官方资料变更，更新来源日期和转译理由；不自动升级项目依赖或改变已经确认的业务规则。
