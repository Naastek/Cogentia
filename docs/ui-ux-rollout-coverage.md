# UI / UX 全路由推广与验收清单

记录日期：2026-09-05；实现、独立审核和重点旅程见下表，最终测试与发布身份以同轮验收包为准。此文件区分代码回归、真实浏览器和发布证据，不把共享组件接入等同于逐页验证。路由、发布状态及权限以 `frontend/src/app/routes.ts` 为准；运行时页面分发以 `frontend/src/App.tsx` 为准。

## 使用规则

- 每项只有在代码、最小回归、隔离 `cogentia-local` 示例数据的真实 API/浏览器旅程均通过后，才可标为“已验收”。
- `preview` 也要检查可访问性、权限和只读/能力不可用表达；`reserved` 只检查不可用表达、访问策略与旧链接，不因本次改造开放业务能力。
- 页面复用 `@ds`、Page Pattern、`MoneyText` 等公共能力，只说明“基础覆盖”；它不等于信息层级、指标口径或全状态验收已完成。
- 任何成本、价格、利润、提成、凭据或受限字段的隐藏仅由后端权限保证。布局、导出、tooltip 和已保存视图不得成为权限边界。

## 状态矩阵（所有适用路由）

| 状态 | 必验行为 |
| --- | --- |
| 会话加载、未登录、登录失败、会话失效 | 不闪现受限数据；登录错误可理解；失效后返回登录，目标地址按授权规则恢复。 |
| 首次改密、账户切换 | 弹层焦点圈、Esc/关闭、错误恢复；初始凭据仅沿用受权一次性交付，不在普通列表响应或日志中泄露。 |
| 无权限、只读、能力加载/失败 | 区分“无权限”“接口未开放”“读取失败”；提供安全返回或重试；不得伪装为空数据。 |
| loading、空数据、真实零值、缺数据、部分源失败 | 明确不同文案和恢复入口；未知值不得显示 `¥0.00`。 |
| 列表、详情、抽屉、菜单、弹层、上传 | 键盘可达，关闭后焦点返回；长名不裁断关键身份/金额；滚动区使用 `ds-scrollarea`。 |
| 写入、锁账、失败、成功、返回 | 后端权限/锁定仍生效；一次性结果走通知；深链携带允许的筛选，返回保留范围与位置。 |
| 320/390/720/1024/1280/1440、200% 缩放、深色、减少动态 | 主动作、对象、状态和主要数据不遮挡；窄屏触控目标 44px，桌面控件 34px。 |

## 路由覆盖清单

下表记录各路由的共享边界与本轮实现范围。实际浏览器及状态证据见文末；业务能力仍服从各路由发布状态与后端授权。

| 路由 / 状态 | 共享边界 | 本轮实现与核验范围 |
| --- | --- | --- |
| `/workbench` released | `CoreDashboardPage`、AppShell、AI 全局入口 | 默认结果而非常驻配置；任务读模型、权限计数、深链/返回；净销售与出库口径/截至日；AI 与底部操作避让。 |
| `/profit` released | `ProfitDashboardPage`、金额权限组件 | 后端期间/覆盖/缺项/月结投影；试算与锁定分离；无数据不显示零；多月和受限字段验收。 |
| `/performance` released（能力关闭时只读） | capability loading/error/unavailable 页 | 规则版本、归属范围、基数、未归属和锁定状态；能力开/关、读取失败与只读旅程。 |
| `/products`、`/products/:id` released | List/ObjectDetail Pattern、DataTable | 产品身份与维护视图；详情单一生命周期；“关联货品”动作；归档/删除语义经后端核实后统一；详情面包屑和返回范围。 |
| `/goods`、`/sales-units/:id` released | `SkuChannelPage`、详情 route 匹配 | 货品编号、组成、仓库映射、单位和待校正状态；产品维护任务视图；详情深链与无权限字段。 |
| `/sales/volume` released | `OutboundDashboardPage`、分析组件 | 样板首屏：范围在数据前、趋势/驱动上移、金额主显示唯一；店铺/货品贡献的口径与敏感字段。 |
| `/sales/reconciliation` released | ListPattern、表格偏好 | 样板首屏、四主指标、日常/金额/追溯视图；合理差额与未解决差异分开；导入/对账/锁账上下文。 |
| `/sales/volume/mappings`、`/sales/volume/import/conflicts` released | Workflow、PageHeader | 上下文面包屑和返回原筛选；对象/来源 ID 不截断；批量、失败、重试与权限旅程。 |
| `/sales/data-import` preview | capability 门、Workflow | 导入范围、来源、校验、处理中/错误/成功恢复；preview 可见性与未开放写入表达。 |
| `/sales/exceptions`、`/sales/refunds` released | Workflow、退款现有明细 | 全过滤集聚合而非分页加总；异常原因/影响/动作；原销售、确认退款、剩余可退及规则/锁定/失败状态。 |
| `/sales/monthly-stats`、`/sales/monthly-stats/import` released | Analytics/Workflow | 附件统计与正式销售分开；人员、文件、调整、提成底数、原附件；导入覆盖边界、锁定和返回。 |
| `/sales/shops`、`/sales/attribution`、`/sales/quotes` released | Settings/Workflow/List | 写能力开关、规则版本/生效期、授权字段；店铺/归属/报价的长表、弹层与错误恢复。 |
| `/inventory` released | ListPattern、快照/批次组件 | 无快照显示“— / 暂无快照”；仓库快照日、不可估值项、效期仅在阈值已配置时告警；导入预览与确认。 |
| `/content`、`/content/products`、`/content/videos`、`/content/videos/:id` released | `ContentManagementPage`、内容列表/详情 | 范围、来源、报表、粒度、版本、覆盖；不可加指标不误聚合；内容运营任务视图、视频详情返回。 |
| `/content/accounts` released | Settings 组合 | 账号身份、平台、数据覆盖/新鲜度、无权限与空态；不把配置状态当真实同步。 |
| `/content/imports` released | Workflow、内容导入样板 | `FilePicker` 替换原生控件；总体摘要 + 来源覆盖表；文件/观测/统计期分离；拖放、校验、失败/恢复。 |
| `/integration/ai-analysis`、`/integration/external-api` released | Settings、权限门 | 凭据不回显；配置、实际可读取、最近成功/失败、重试区分；并入 MCP/集成并行改动时由集成人复核。 |
| `/integration/import-templates` preview | Settings 组合 | 模板版本、仓库绑定、覆盖范围、错误恢复；preview 和权限状态。 |
| `/account/me`、`/system/users`、`/system/roles` released | Settings、账户/密码 Dialog | 用户总数/启用/初始设置状态优先；角色权限有效投影；密码、停用、审计与切换账户的安全状态。 |
| `/system/audit-logs` released | ListPattern、管理员权限 | 审计筛选、分页、长值、敏感字段脱敏和无权限；不可将内部密钥或密码展示为可读数据。 |
| `/:context`：`/month-close/:month` preview | route matcher、capability 门 | 面包屑、月范围、锁定 409、只读/未开放/失败状态；不得把预览视为已结算。 |
| reserved：`/workbench/alerts`、`/profit/expenses`、业绩子页、`/sales-units`、`/month-close`、来源页、连接器、导出日志、备份 | `PlaceholderPage` 或 `PausedIntegrationPage` | 仅验收“预留/暂停”与安全替代入口、无权限和旧链接；不在本轮解锁或伪造数据。 |
| legacy redirects、NotFound | `matchRoute`、replace redirect、`NotFoundPage` | 保留 query/hash；重定向后标题、侧栏、筛选语义正确；未知路径不暴露内部路由。 |

## 共享组件与所有权核对

| 需求 | 应归属 | 现有缝隙 / 签收 |
| --- | --- | --- |
| 紧凑 KPI、范围/来源说明、展开解释 | DS `KpiGroup`、`ContextNote`、`Disclosure`；业务层组装口径 | 不把业务计算迁入 DS；四主指标只是常规上限，阻断信息仍须可见。 |
| 标题、面包屑、筛选、操作组 | `PageHeader`、`FilterBar`、`SectionHeader`、`ActionGroup` | PageHeader 已声明 breadcrumbs，需验证所有上下文页实际渲染；FilterBar 需验证自然宽度操作组和窄屏。 |
| 文件选择 | 新 DS `FilePicker` | feature 不直接展示 native file input；格式/大小/重复校验留业务层和后端。 |
| 数值/状态 | 既有公开 `MoneyText`、`QuantityText`、`PercentText`、`DateText`、`StatusBadge` | 不迁移它们的层级；清除重复金额缩写/页面私有格式化，补业务上下文。 |
| 表格与具名视图 | `DataTable` + app preference adapter + 后端偏好接口 | 保留个人布局；新增 viewId/tableKey、筛选白名单、共享授权、加法迁移和审计。 |
| 浮动入口与覆盖层 | `GlobalFloatingAction`、Overlay/FocusTrap | 不以提高 z-index 修复遮挡；验收弹层、表格工具栏和 AI 入口互不遮挡。 |

## 完成门槛与证据

每个路由行至少附：变更文件、对应测试、测试账号角色、fixture 名称/标识、URL、API 结果、目标视口截图或可复现测量、未覆盖状态。全量门槛为 `bash scripts/check-all.sh`，本地 PostgreSQL/backend/frontend 健康检查和真实浏览器旅程均通过；全角色矩阵、深色/缩放/减少动态、键盘焦点、数据权限、错误恢复和发布状态均有记录。

### 2026-09-05 集成验收记录

- 28 个已发布入口已使用真实本地管理员登录逐页访问：无空白、无未处理页面异常、无整页横向溢出。详情与预留/预览/未知地址另行验证。
- 手机密度补验：390px 两项主要 KPI 并排、第三项横排，默认一个优先待办且可展开全部；处理入口保持 44px。销售趋势标题位于 y=636，进入 844px 高的首屏；所有来源错误提示仍可见。
- 对账页密度补验：1280×720、日常对账内置视图、相同本地 API 与样例；表头从 y=427 上移至 y=352，完整可见行数从 5 增至 6；旧个人列布局未重置。
- 工作台与利润摘要的相同在途请求按 API 地址、账户和完整查询范围合并；完成后不保留结果缓存。刷新、账户切换、写入失效与旧请求清理互不污染，具备专项回归。
- 浮动入口增加外部键盘焦点避让，并排除自身焦点；真实 1280×720 对账页行内金额输入框获得焦点后无重叠，失焦恢复和 Portal 首次挂载由专项回归覆盖。
- 工作台实测 320、390、720、1024、1280、1440px；深色与减少动态模式生效，可见控件均有名称；200% CSS 缩放未产生整页横向溢出。CSS 缩放检查不冒充操作系统放大或生产性能指标。
- 产品 `P-EF3BB084`：搜索 `LOCAL-CONTENT-LABEL-01` 得到 1 行，打开详情并通过面包屑返回后关键词、行数保持。
- 待校正货品：工作台 5 条 → `?workspace=pending` → 真实货品资料 → 关闭后仍为该队列 5 条；销售待办显示 33，目标列表完整过滤集 `meta.total=33`，首批分页只有 20 行。
- 命名视图：保存、设首选、离开重进可恢复；只删除了本次创建的 E2E 临时个人视图。旧表增量迁移保留已有默认指针，取消个人默认也不会清除后来选择的其他视图。
- 只读账号：利润页显示无权限且没有金额，不能保存/共享视图。账户切换、权限收回、字段遮罩与服务端拒绝同时有聚焦回归。
- 内容 FilePicker 已实际完成 XLSX 选择、表头预检、明确统计日并确认；同一文件重试返回相同导入 ID；只读账号预检返回 403。
- 合成月 `2099-12` 的月结预检返回 `canClose:false`，因为尚无确认销售导入；按实际规则停止，未虚构或强制锁定。锁定月写入 409 由真实 PostgreSQL 的 `trial-workflows` 等回归验证。
- 报价页请求不存在的 `2026-09` 月结记录返回 404/NOT_FOUND，符合既有 HTTP 契约；页面正常可用，利润投影明确显示“尚无月结记录”。该预期 404 已记录，不宣称网络控制台完全没有提示。

| 阶段 | 完成内容 | 主要验证 |
| --- | --- | --- |
| 1：指标和全局规则 | 指标字典、来源/日期/粒度、状态、完整路由与权限范围 | `ui-metric-contract.md`；独立核对 U01–U32 无源码遗漏 |
| 2：共享基础 | 紧凑 KPI/筛选、34px/44px、FilePicker、面包屑、覆盖层避让 | UI contract/architecture；shared foundation、PageHeader、overlay、DataTable 回归 |
| 3：样板页 | 对账、销量与内容导入；默认主信息、按需筛选与说明 | 真实路由；对应页面测试；同样本前后测量 |
| 4：数据表达 | 利润统一资源、退款完整过滤集汇总、快照/覆盖缺口、未知值 | profit-resource-api、sales-refund-workbench、content-management、CoreInventoryScope、FactoryInventoryPanel |
| 5：工作台 | 权限队列、准确计数、失败与空态、白名单深链、按需配置 | workbench-tasks、workbench-content-tasks、goods-count；33/20 与 5 条真实旅程 |
| 6：视图与识别 | 个人/角色/系统视图、旧布局、版本、对象身份与返回上下文 | table-views 三层回归；真实保存/恢复、详情返回；Sidebar 账户隔离 |
| 7：全页面 | 销售、内容、产品、库存、用户、集成、Shell 与能力状态 | 28 入口、六宽、主题/缩放、权限/预留/未知路径；MCP 同批集成审核 |
| 8：交付 | 聚焦回归、全量 gate、本地示例与浏览器、备份、不可变 SHA 发布 | 最终测试及部署结果写入同轮验收包，不由本表猜测提交 SHA |

### 可检查的本地示例

本地界面 `http://127.0.0.1:15173`，后端 `http://127.0.0.1:18787`。数据库为隔离 `cogentia-local` 验收环境中的 `cogentia-reconciliation-local`，示例通过默认关闭的明确本地 fixture/受权正式 API 创建，未修改普通 seed 范围。

| 示例 | 标识 / 路径 | 实际结果 |
| --- | --- | --- |
| 双店铺、缺成本有效报价 | `LOCAL-UI-ROLLOUT-A/B`；`Q-3637DD75`、`Q-E0CC3C02`；`/profit?month=2026-09` | `trial`、`incomplete`、缺成本 2 条、产品毛利 `null`；未冒充店铺结算利润 |
| 已知零库存 | `FA-LOCAL-UI-ZERO`；产品 `P-EF3BB084`、`LOCAL-UI-ZERO-BATCH`；产品中心工厂库存 | 实际数量 0 |
| 没有快照 | `FA-LOCAL-UI-MISSING`；产品中心工厂库存 | 实际查询 0 行，不显示为已知零库存 |
| 无金额内容导入 | `CIM-574f15f3-09b4-45cf-884a-b5d4f3993d3f`；`/content/imports` | 1 条确认事实，2026-10-02；同一文件重试无重复 |
| 内容与校正对象 | `LOCAL-CONTENT-LABEL-01`；`/content/videos`、`/goods?workspace=pending` | 可检查身份待关联、来源覆盖与校正队列 |

凭据仅保存在本机受限 fixture 文件中，未放入仓库、截图或本说明。测试自有浏览器均已关闭。原本地 PostgreSQL 卷被完整保留；因 Docker 数据盘满，实际验收使用 `/Users` 共享目录上的原库完整副本，避免更改其他项目数据。

### 证据与边界

本轮非敏感验收包位于当前任务的 `acceptance/` 目录，包含 `cogentia-final-e2e.json`、`cogentia-followup-e2e.json`、`cogentia-goods-flow-e2e.json`、`cogentia-ui-rollout-fixture-result.json` 和对应截图。原始审计的前图保留不改写；同样本重测另存。全部状态的程序化回归与重点真实旅程组合用于签收，未声称穷举所有路由 × 角色 × 视口的笛卡尔积。

本地 Docker 镜像重建受数据盘空间限制；发布镜像必须由预发主机从精确提交生成，并在部署后核验最终容器、数据库、HTTP 与实际 JS/CSS 哈希。PostgreSQL 发布备份已以 `pg_dump -Fc` 创建并通过落盘后的 `pg_restore --list` 校验；不为应用回退重写或删除业务数据。

## U01–U32 问题签收映射

此表把原计划的问题编号连接到当前实现和已取得的专项证据。它不声明已穷举所有角色、状态、路由和视口组合；业务规则未配置、能力未开放或数据未确认时，页面仍应保持“未配置 / 不可用 / 待确认”的真实表达。

| 编号 | 当前实现指向 | 专项验收或仍待证据 |
| --- | --- | --- |
| U01 | `KpiGroup`、对账页紧凑摘要与 `FilterBar` | 对账相同样本 1280×720 的六行/表头位置已复测；其他页首屏按路由表继续签收。 |
| U02 | `OutboundDashboardPage` 将趋势与驱动放入主分析区 | 两种桌面视口的截图/测量随验收包归档。 |
| U03 | `CoreDashboardPage` 默认显示经营结果和 `WorkbenchTasks`，配置收进 `Disclosure` | 工作台桌面与手机真实旅程已记录。 |
| U04 | `docs/ui-metric-contract.md`、利润 resource context 和 KPI 来源说明 | 指标名称、来源、范围随页面/API 回归核对；受限金额仍由后端投影。 |
| U05 | `DateText` 与导入/统计/观测范围说明分别呈现 | 逐页只核对适用日期类型，不把缺失来源推断为业务日期。 |
| U06 | `KpiCard`、`ErrorState`、`NoPermissionState`、工作台与库存失败态 | `WorkbenchTasks`、`CoreInventoryScope`、利润页回归覆盖重点空值/错误；全状态矩阵不声称穷举。 |
| U07 | 公共 `MoneyText`、`QuantityText`、`RatioText`、`DateText` 和表格格式 | 页面/表格/tooltip 一致性纳入共享组件与重点路由复核。 |
| U08 | 指标契约规定分母零、期间与不可加指标；内容页按来源/粒度展示 | 不完整期间与未知值保持待确认，不合成为比例或趋势。 |
| U09 | `/api/profit-dashboard/resource` 提供期间、覆盖、缺项、试算和月结投影 | `ProfitDashboardPage` 及 API 回归；月结缺记录维持真实状态。 |
| U10 | `workbenchTasks` 权限队列、动作深链和列表返回上下文 | 33/20 销售及待校正货品真实旅程已记录。 |
| U11 | 退款汇总/workbench 后端聚合与 `requirePermission` | 分页总数与角色投影由工作流/API 回归；不以首屏行数代替总数。 |
| U12 | 对账“含已解释差额”与“金额待处理”分开，工作台保留来源错误 | 对账样板和待办专项回归已覆盖可追溯与未知来源。 |
| U13 | `DataTable` 具名的日常、金额、追溯任务视图与列组 | `TableViews`、`DataTable` 回归；样板页视图对比已记录。 |
| U14 | table-view registry、个人默认、版本并发、加法迁移和 app adapter | 保存/恢复、旧布局、账户隔离、删除/默认指针均有专项回归与真实临时视图检查。 |
| U15 | 产品/货品/内容对象标签、详情身份与 `App` 上下文返回 | `P-EF3BB084` 和内容/货品示例的列表—详情对应已检查。 |
| U16 | 产品详情的单一生命周期及归档/删除文案沿用实际后端动作 | 未开放物理删除时保持预留，不以 UI 伪造可执行生命周期。 |
| U17 | DS `FilePicker` 已接入内容导入，重复文件仍交业务/API 处理 | XLSX 选择、预检、确认、同文件重试和只读 403 已实测。 |
| U18 | 内容导入按来源、报表、粒度、观测/统计边界展示覆盖 | 缺口仅按可证实来源表达；“建议补导入”不由全局最大日期推断。 |
| U19 | 用户总览紧凑 KPI 和账户启停/初始设置状态 | 用户、角色、只读路径纳入路由与权限验收。 |
| U20 | `GlobalFloatingAction` 避让固定区与外部焦点 | Portal、窄屏、键盘、外部焦点/失焦恢复专项回归和真实对账输入框检查已记录。 |
| U21 | `Sidebar`、导航偏好、`PageHeader` 使用统一中文入口名称 | 常用/最近受当前用户和可访问页面过滤；Sidebar 专项回归覆盖账户/权限切换。 |
| U22 | `PageHeader` breadcrumb、`App` 的允许 query/hash 回跳、任务深链白名单 | 产品返回、月度/任务目标路径和旧 URL 由路由回归及真实旅程核对。 |
| U23 | `routes.ts` 发布状态、能力页和后端 `requirePermission` 分层 | 预览/预留保持不可用表达；只读利润账号和服务端拒绝已重点复核。 |
| U24 | compact KPI ≤640px 两列，第三项横向；待办手机默认一项可展开 | 390px 无横向溢出、趋势标题 y=636、44px 操作入口已实测。 |
| U25 | DS 紧凑控件和待办操作使用 34px/44px 契约 | 重点移动操作与桌面组件已检查；其余控件随逐页验收记录。 |
| U26 | `DataTable` 键盘、浮动入口 focus、状态组件和主题/缩放样本 | 已有重点键盘/焦点、六宽、主题与 CSS 200% 记录；非穷举无障碍声明。 |
| U27 | 库存快照/估值、退款、附件/提成与利润试算各有独立上下文 | `CoreInventoryScope`、退款/利润/导入回归及本地样例核对不可用态。 |
| U28 | 集成页把配置、实际可读、最近成功/失败与重试分开 | 连接器能力仍以真实后端为准；未开放能力保留不可用状态。 |
| U29 | `@ds`、Page Pattern、DataTable adapter 与 architecture guard 作为共享边界 | 重点调用方和共享组件回归已覆盖；后续新增页面仍须接入同一边界。 |
| U30 | 指标契约记录口径；无阈值/责任人/时效依据时明确未配置 | 未增加推测性 SLA、阈值或责任字段。 |
| U31 | 本文件路由矩阵与 28 个已发布入口实访记录 | 此为覆盖清单与重点验收，非路由×角色×状态全组合穷举。 |
| U32 | in-flight 请求按地址/账户/query 隔离、写入失效和旧 finally 防串；共享组件专项回归 | `client-session` 覆盖并发竞态；最终浏览器性能 JSON 已归档，条件与限制见下文。 |

最终 `check-all` 结果记录在同轮验收包 `cogentia-release-manifest.json`；不可变提交、部署及预发 HTTP/资产/数据库证据记录在 `cogentia-staging-release-proof.json`。这些文件只在实际验证后记录成功，本表不替代发布身份与运行状态证明。

### 最终布局与性能补验

- 销量主趋势使用唯一精确 h2 测量：1280×800 的标题 y=471.30，趋势区域首屏可见 342.11px；1440×900 的标题 y=429.30，可见 484.11px。此前宽泛文本匹配得到的 16px 已明确作废，未用作布局结论。
- 对账同一已登录会话的三次 warm 首次可用表格为 284/340/132ms，各 10 个 API；一次仓库筛选到数据展示为 280ms、2 个 API。样例只有该仓库，筛选前后均 35 行。
- 这些是开发模式的小样本测量，首次可用表格口径与早期标题出现口径不同，不直接计算加速百分比，也不作为生产 Web Vitals。新增视图读取使该页请求数由早期 8 增至 10；后端完整集聚合和摘要在途请求合并具备专项回归。
- 证据：`cogentia-ui-final-performance.json` 及双桌面视口截图；浏览器已关闭，无页面/控制台/HTTP 错误。

### 同批外观与侧栏补验

- 同批纳入共享组件及产品、库存、内容、报价、退款等业务页面的去装饰框线样式；表格和导航选中用连续底色，表单、错误与键盘焦点仍保留识别边界。
- 真实浏览器 11 个桌面/390px/深色场景覆盖产品、库存、内容、对账、利润；无整页横向溢出和页面异常。产品行菜单、新增对话框、Esc 关闭与还焦点通过。
- 常用/最近区域接入后的导航网格改为按内容从顶部排列，避免短列表拉出空白；选中侧栏项直接使用共享焦点阴影，避免 `none` 与阴影列表组合造成焦点环失效。
- 最终 `cg-01a06f36-border-acceptance.json` 中侧栏与行焦点均可见；两组外观 E2E 覆盖深浅主题、表格冻结列选中、分段选择与可操作状态按钮。
