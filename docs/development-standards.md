# Cogentia 开发规范

本文是日常开发、评审和发布的统一执行入口。它不重复定义业务规则，而是说明修改应放在哪里、按什么顺序验证，以及完成标准是什么。

## 1. 事实来源与优先级

发生冲突时，按下列顺序判断：

1. [`AGENTS.md`](../AGENTS.md)：不可违反的数据安全、鉴权、架构和发布硬约束。
2. 运行时代码与测试：后端授权、事务、脱敏和 HTTP 行为的最终事实。
3. [`frontend/src/app/routes.ts`](../frontend/src/app/routes.ts)、角色 `visiblePages`、路由角色门与 [`backend/src/auth/pagePermissionMap.ts`](../backend/src/auth/pagePermissionMap.ts)：页面发布状态和有效权限投影。
4. [`docs/architecture.md`](architecture.md)：当前模块、依赖方向和运行拓扑。
5. [`UI_SYSTEM_CONTRACT.md`](../UI_SYSTEM_CONTRACT.md)：Design System、页面模式、交互、状态和视觉验收规则。
6. [`README.md`](../README.md) 与 [`CLAUDE.md`](../CLAUDE.md)：开发运行说明、长期背景和已知边界。

`docs/reports/`、`docs/superpowers/` 和 `.superpowers/` 是历史证据，不是当前开发规范。

## 2. 修改放置规则

先确定模块和 seam，再写代码。一个调用方只应学习完成任务所需的最小接口。

| 变化类型 | 所属模块 | 规则 |
|---|---|---|
| 通用视觉、控件、布局、覆盖层、反馈、表格能力 | `frontend/src/design-system` | 从公共 `@ds` seam 导出；不得依赖 `features`、`app` 或 `api` |
| 跨页面复用且带业务语义的交互 | `frontend/src/business-components` | 可以依赖 `@ds`，不得依赖 Feature 实现 |
| 单一业务中心的页面编排 | `frontend/src/features` | 组合公共模块；不得建立页面私有 Design System |
| 路由、会话、base path、全局能力注入 | `frontend/src/app` | 保持薄组合；应用行为通过 Adapter 注入 Design System seam |
| HTTP 调用和错误归一化 | `frontend/src/api`、`frontend/src/app/feedbackAdapter.ts` | API 错误不得直接进入 Design System |
| 跨表业务流程、锁与事务 | `backend/src/workflows` | 不得依赖 Express；一个业务写入在一个事务内完成 |
| 参数化 SQL 和数据投影 | `backend/src/db/repositories` | 不得反向依赖 `app.ts` 或 middleware |
| HTTP 路由、权限门、响应与脱敏 | `backend/src/app.ts`、middleware | 后端是授权、校验和脱敏的最终边界 |

若同一能力会被多个调用方重复实现，应把复杂度下沉到共享模块；若只有一个实现且没有真实变化点，不增加假想 Adapter。

## 3. 标准开发流程

### 3.1 修改前

1. 按 AGENTS.md 的默认环境规则检查所有工作树、分支、HEAD、未提交修改及任务归属，默认在已有主工作区确定集成基线；额外工作区的创建、归属和整合清理遵循 AGENTS.md。逐文件核对并保留已有工作，同文件冲突先协调，不整体暂存其他任务草稿。若 `.agents/skills` 存在，读取与任务相关的规则；不存在时如实记录，不虚构本地技能。
2. 阅读本次涉及的事实来源和相邻实现；路由或角色问题必须同时检查前端路由、侧栏配置、`visiblePages` 和后端权限投影。
3. 明确数据安全边界：是否涉及真实业务数据、敏感字段、月结月份、迁移、种子、导入或批量修复。
4. 写清用户旅程：谁进入、从哪里进入、看见什么、可以做什么、失败后如何恢复。
5. 选择已有 Design System 模块和页面模式；缺少公共能力时先扩展 seam，再由 Feature 调用。

### 3.2 实现中

- 保持改动局部，不顺手重写无关模块。
- 业务规则不得只存在于前端；金额、数量、比例、权限、脱敏和事务必须由后端保证。
- 页面不得复制通用控件、表格、覆盖层、状态徽标、数值格式化或反馈实现。
- 新增接口时同时定义成功、空结果、校验失败、权限失败、冲突和重试语义。
- 写操作必须可防止重复提交；长任务必须有稳定的 loading、成功和失败闭环。
- 数据迁移默认只允许加法式 schema；一次性修复必须默认关闭、先备份、可核数、可审计。

### 3.3 测试与评审

1. 先跑最小回归测试，覆盖问题的失败路径和修复后的行为。
2. Critical、High、Medium 问题必须有回归测试；不得通过放宽权限、校验或脱敏让测试转绿。
3. Material、风险较高或多文件改动需要独立评审；评审结论必须在提交前处理或明确证明为非问题。
4. 最终必须运行：

```bash
bash scripts/check-all.sh

POSTGRES_PASSWORD=verification-only-password \
AUTH_SECRET=verification-only-auth-secret-32-characters-minimum \
docker compose -f docker-compose.staging.yml config --quiet
```

依赖、Dockerfile、Node、PostgreSQL 或运行时变更还必须运行 `bash scripts/staging-build.sh`。

#### 验证记录与复用

`check-all.sh` 是本地统一入口，任务命令和依赖统一由 `scripts/verification-tasks.mjs` 定义。安装后先执行审计，并尽早启动后端长测试；前端不再等待无关发布脚本回归。任务并行预算为 2，保留 typecheck → frontend bundle → E2E 的真实依赖，避免构建与 dev server 同时改写地图资源目录。审计或独立任务失败仍收集其余独立检查，最终全部必需任务通过才发布验证记录。后端测试内部默认仍串行。每个阶段输出开始、结果和耗时，详细日志与 `timings.json` 存放在忽略提交的 `output/verification/<run>/`。同一工作目录只允许一个完整门禁运行；遇到 `running.lock` 时先检查其中的 `owner.json` 和所属进程，确认原任务退出后才清理锁，不终止其他任务。

- **Nx/minimatch 兼容补丁**：三域锁定官方 minimatch `11.0.4`，保留 Nx `23.3.0`。根 `npm ci` 的 postinstall 执行 `scripts/nx-minimatch-patch.mjs`，只把 Nx 的三处 `makeRe().test()` 改为官方 `Minimatch.match()`，不恢复旧正则匹配器。补丁先核验固定 Nx/minimatch 版本及三文件原始/已补丁 SHA-256；未知版本或字节失败，重复安装幂等。`check-all.sh` 在依赖准备后独立只读核验补丁，`--ignore-scripts` 不能授予通过证明。`node --test scripts/nx-minimatch.test.mjs` 覆盖三个真实调用路径、本地 Git 标签、非法模式、限时限内存恶意模式及安装检查。上游 Nx 原生采用安全 minimatch 后，移除 postinstall/补丁器/门禁检查，保留匹配与安全回归；不得只移除审计或强行换未知 Nx 版本。
- **依赖复用**：包清单、`package-lock.json`、`npm-shrinkwrap.json`、npm 配置、Node/npm、平台与执行环境均进入依赖键；只有键匹配且已安装文件内容一致才复用。缺失或变化时重新执行 `npm ci --no-audit`，不会自动改写锁文件。确定重装的旧依赖只检查目录、文件类型和链接边界，不再读取即将丢弃的全部文件字节；该结果不能授予复用资格。安装后及门禁完成、记录发布前仍做完整内容核验。编译器/Vite 的临时缓存不作为依赖包内容。
- **检查复用**：源码（含未提交文件及本地 `.env*`）、依赖内容、工具环境、PostgreSQL Docker 环境和构建产物都匹配时，复用最近 4 小时内通过的架构/UI 契约、脚本回归、前后端 typecheck/test/build/lint。唯一生产调度器为 Nx；每项检查只有输入、依赖、有效期、产物及独立任务证明匹配时才可复用。未知路径保守纳入所有任务输入，新增或变化时全量失效。
- **当次验证**：浏览器金丝雀和根目录、前后端漏洞审计每次执行。任何失败或运行中检测到输入变化，均不会留下可用于发布的通过记录。独立评审与真实本地业务验收仍按本规范执行，自动化记录不代表它们已完成。
- **提交与发布衔接**：完成检查后，提交相同文件内容不会使结果失效。在原验证机器和环境中执行 `bash scripts/check-all.sh --verify-sha <完整SHA>`，核对干净的当前提交、实际输入/产物和记录；该只读命令要求金丝雀/漏洞审计在最近 15 分钟内通过。过期时再次执行默认入口刷新，仍可复用有效的耗时检查。合并、追加修改或其他任务改动导致指纹变化时重新验证。 准备部署时，另在可信验证机执行 `bash scripts/check-all.sh --emit-attestation <path>` 生成绑定完整 SHA、源码/依赖指纹与当次金丝雀/审计结果的 HMAC 证明；`--verify-sha` 只核对本机收据，不能代替该证明。发布入口会校验证明的 SHA、签名与时效，服务器部署 env 需提供同一独立 `RELEASE_ATTESTATION_KEY`（详见[前后端选择性发布](component-releases.md)）。
- **测试计时文件**：每个进程/worker 模块实例向自己的 JSONL 文件同步追加阶段记录，不为每条记录创建文件；仅测试环境和显式绝对输出目录启用。消费者兼容历史单条文件与多行文件，忽略不完整尾行。失败详情和业务数据不进入计时记录；写入失败不影响原测试结果。这里不自动删除历史证据，历史保留策略与活跃任务清理另行处理。
- **安全环境诊断**：实际检查的 `environment-changes.json` 只列与上次成功记录相比新增、移除或变化的变量名。私有随机密钥以 `output/verification/environment-diagnostic.key`（0600）保存在当前工作树，成功记录仅保存按变量计算的 HMAC；不输出值，不上传密钥或诊断收据。旧记录、密钥更换或不安全文件明确记为无法比较；不扩大环境忽略名单，不改变缓存资格。`--verify-sha` 和 `--plan` 不创建诊断密钥。
- **执行器与计划**：默认入口只使用 Nx，`--engine nx` 是显式同义选项；旧 `--engine legacy` 明确拒绝，需无缓存全量重跑时使用 `--force`。只读 `--plan` 展示逐任务复用依据，不安装依赖、恢复产物或发布资格；实际执行以本轮 `task-cache-plan.json` 及最终证明核验为准。不再每轮计算另一份非权威 shadow plan。旧 legacy 源码快照仅用于本地性能对照，不作为生产回退入口。
- **计时解释**：`timings.json.stageSummary` 分列安装、检查、构建、浏览器和安全阶段的累计工作量、去重活动时间及历史复用耗时。并行类别仍可重叠，不能将它们相加冒充总墙钟；Nx父阶段不与子任务重复计数。后端 `test-users.hash` 只计实际生成哈希，包含在原用户准备阶段中，不能重复相加。
- **测试用户哈希准备**：`backend/tests/helpers/testPasswordHashes.ts` 仅缓存当前模块内同一合成用户及同一密码对应的真实 scrypt 哈希；用户身份或密码变化重新生成，独立模块互不共享。普通 `hashPassword`、成本参数、随机盐、角色/权限写入及每个数据库的用户准备保持原行为；认证、改密和随机盐专项测试仍走真实算法。模块隔离影响命中率，尚不能据微基准宣称整套提速。
- **测试分组**：后端 `npm test` 仍执行完整测试集；`npm run test:unit` 仅运行 `tests/helpers/testProjects.ts` 中明确核查过、不需要 PostgreSQL 的测试。其余及新增文件默认进入 `database` 项目（`npm run test:database`），继续使用原独立 PostgreSQL setup。两个项目共享原超时与串行默认；受控并发对照用 `npm test -- --fileParallelism --maxWorkers=2`，不允许用例并发、共享可变数据库或降低哈希强度。匿名 health、request ID、invalid JSON 测试可显式省略不使用的用户准备，其他权限旅程保留完整 fixture。
- **执行与自测**：Nx 和 CI 分组均通过 `nx-task.mjs` 执行已登记任务，复用取消、进程组清理、日志及产物检查。验证器 CLI 自测只准备两类契约和一个动态脚本测试代表，不复制整份空任务清单；实际仓库任务覆盖由清单回归核验，收据、输入变化、失败失效及发布窗口断言保留。任务证明共享目录在主进程顺序阶段初始化，再允许并行写入不同任务证明。
- **重复准备与构建**：测试 helper 在每次调用内去重并批量补齐权限，仍对每个数据库独立准备角色和用户，保留已有权限描述。后端 `typecheck` 使用 `--noEmit` 覆盖源码、测试及工具；`build` 仍独立清理并生成生产 `dist`，不把类型检查产物当部署构建。前端完整门禁在 typecheck 后调用既有 `bundle`，独立 `npm run build` 仍包含类型检查。
- **启动迁移往返**：静态建表/索引与追加式 DDL 各按原顺序合并发送；每次启动仍执行全部语句，不使用“已迁移”缓存或复用测试数据库。原会话锁、BEGIN/COMMIT/ROLLBACK、完整性查询与 revision 触发器检查保留。测试计时中的 `database.migrate.static/additive/integrity` 已包含在 `database.migrate` 内，不重复相加；优化须通过失败回滚、锁释放、并发迁移和既有数据保护回归。
- **记录边界**：`receipt.json` 是本机工程流程证据，不是签名的跨机器发布凭据，不提交到 Git，也不复制到服务器冒充服务端验证。跨机器、工具环境变化或缺少记录时重新验证。线上版本、环境、健康和实际资源始终当次核验。

显式全量重跑用 `bash scripts/check-all.sh --force`，同时重装依赖用 `--fresh`；两者仍执行全部门禁。普通开发、提交和发布优先使用默认入口及 `--verify-sha`，不因进入下一个阶段而自动强制重跑。夜间完整检查使用 `--fresh`。

依赖安装收据不等于检查通过收据。普通源码变动在安装输入不变时可复用依赖，但必须按原源码/配置/产物规则失效检查；环境变化仍进入原指纹，不因它可能来自代理会话就忽略。明确的调用关联标识 `CODEX_TOOL_CALL_ID` 不影响执行配置，因此不进入指纹；仅排除这个精确名称，其他 `CODEX_*`、未知变量及实际构建/运行配置仍参与核验。双锁文件存在时由 `npm ci` 按 npm 规则优先使用 `npm-shrinkwrap.json`，门禁保守地核验两份锁文件，任一变化都失效。损坏收据要求重新安装；安装或当次漏洞审计失败时不能离线沿用旧通过记录。前端门禁已先运行完整 typecheck，再调用 `npm run bundle`，无需再手动执行一次含 typecheck 的 `npm run build`。发布镜像与本机 dist 的复用边界见[构建一次与制品晋升](component-releases.md#构建一次与制品晋升)；这不减少权限、安全、迁移、回滚、UI 或真实业务验收要求。

完整检查先确认 `postgres:17-alpine` 镜像存在，缺失时拉取后再冻结任务输入，避免冷环境在后端测试中首次拉取导致末尾输入漂移。`--verify-sha` 保持只读，不准备或拉取镜像。

首次运行或 Playwright 升级后，先在 `frontend` 执行一次 `npm run e2e:install`。`check-all.sh` 不在门禁中下载浏览器；浏览器缺失会让 E2E 明确失败，避免 CDN 不可用时把其他检查无限挂起。随后脚本会运行使用动态空闲端口的隔离前端金丝雀；它验证登录、首次改密校验和权限边界的浏览器交互，但其 API fixture 不代表真实 PostgreSQL，也不证明后端 RBAC 或改密成功。CI 的浏览器安装有 10 分钟上限，失败时 trace/screenshot 统一上传自 `output/playwright`。数据库就绪和完整用户旅程仍必须按下一节使用 `cogentia-local` 的真实 backend/frontend/PostgreSQL 验收。

后端自动化测试由 `backend/tests/globalSetup.ts` 管理专属 PostgreSQL 容器和 Docker 临时卷，使用随机名称与 `com.cogentia.test-owner` 标签核验归属。测试结束、启动失败、正常进程退出及 SIGINT/SIGTERM 中断时，按容器、临时卷的顺序清理并回读确认无残留；测试容器日志限制为两份 10MB 文件。Colima 中不得把 macOS 临时目录直接当作数据库 bind mount：删除宿主临时目录不等于删除虚拟机内的同名目录。SIGKILL、断电或 Docker 不可用可能阻止退出清理；恢复后先核验标签、所属任务与挂载引用，再逐项处理残留，保留其他任务和本地业务验收数据。

发布工具的观测字段：`release-deploy.mjs` 在原 `release.json` 增加 `timings`，分列预检、构建、镜像核验、备份及校验、替换各端（含原就绪等待）和运行时验证；`release-verify.mjs` 分列 checkout、环境、容器、公网健康、401 与页面/资产检查。二者向 stderr 输出 `[release-timing]` JSON，字段仅固定阶段名、起止时间、单调时钟耗时、结果；不记录命令参数、环境值、URL、响应或错误内容。计时输出失败不能替代原结果。外层 Git 传输、归档及人工等待不在这些阶段内，不能称为完整发布墙钟；`--plan-only` 只观测预检，不写发布记录。原命令顺序、退出码、锁、shell trap、备份及健康门未调整。

### 3.4 本地运行验收与示例数据

每次可运行的代码、配置或业务行为改动在整库门禁通过后，还必须完成本地运行验收。纯讨论、只读检查和纯文档修改不要求启动本地服务。

1. 使用独立的 `cogentia-local` Compose identity 和本地 PostgreSQL；优先复用已确认环境隔离、版本及配置符合本次验收要求的 PostgreSQL/backend/frontend 服务，缺少时再启动，避免每个任务重复开启。不得连接 staging 或生产数据库。
2. 记录本任务启动或复用的服务、进程、端口及容器归属，检查 backend 健康接口和 frontend 页面均可访问；无法复用且默认端口已被占用时，改用空闲端口，不终止无关进程。
3. 为本次受影响旅程准备最小但关系完整的示例数据，覆盖用户需要检查的主要成功状态；修复涉及空态、权限、锁定或失败恢复时，也要准备对应场景。
4. 示例数据通过正式受权 API 创建；批量或复杂场景可以提供专用本地 fixture 脚本，但该脚本必须显式执行、默认关闭、拒绝非本地环境、可重复运行且使用明显的 `本地验收` 标识。不得把业务示例扩入 `backend/src/db/seed.ts` 的普通启动路径。
5. 用浏览器/API 实际走通受影响路径，记录验收时的本地 URL、健康状态、示例数据名称或 ID、登录/权限前提、检查路径与结果。不能完成上述验收时，将任务报告为未完成并说明阻塞项。
6. 验收完成后默认停止本任务启动的临时 backend/frontend 服务，关闭或释放本任务浏览器会话；只有用户明确需要继续预览时才保留。停止前核对归属和活动状态，确认未被其他任务使用；复用的服务、其他活跃任务资源及用户浏览器不得关闭。本任务独占的临时 PostgreSQL 可停止，但数据库卷、示例数据及备份必须保留，不执行删除数据卷或重置数据库的清理操作。
7. 清理后确认本任务进程退出、端口释放，并在交付中报告资源状态；服务已停止时标明 URL 是验收时的地址，提供可复现的启动方式，不能称为当前可访问。用户要求继续预览时，核验并提供当前可访问的 URL。验收通过后的正常停服不影响完成状态；归属不明、仍被使用或清理失败的资源先保留，报告具体残留及原因。

示例数据同样受真实后端权限、校验、事务和脱敏约束，不得包含真实客户、员工、账号、价格、成本、利润或密钥。用户未要求清理时保留在隔离本地库中供复查；需要清理时优先通过正式归档/删除能力处理，不得重置数据库。

backend 运行日志统一为 Pino JSON。HTTP 请求只记录 request ID、方法、Express 路由模板、状态码和耗时；禁止记录原始 URL、查询参数、headers、body、令牌、用户资料或财务字段。异常日志只记录事件类型和安全错误分类，原始错误信息不得进入日志。

## 4. 前端与 Design System 验收

每个触及的已发布页面至少复查以下状态：

- 初始加载、空数据、筛选无结果、加载失败与重试。
- 字段校验、提交中、成功、失败、重复点击。
- 只读权限、无权限、敏感字段遮罩、历史月结记录读取及历史月份正常写入。
- 弹窗、抽屉、菜单、标签页的键盘操作与焦点返回。
- 窄屏、浅色/深色主题、减少动态效果。

同时检查：

- 页面只有一个明确主操作；空状态操作不与页头重复。
- 提示语说明“发生了什么、下一步做什么”，不暴露接口名、权限码、表名或实现细节。
- 逐条检查新增常驻说明：删掉后是否会导致用户误解数据、作出错误选择或不知道下一步？如果不会就删除。
  标题和加载/空态描述不重复；可选帮助按需展开，影响判断的权限、风险与数据缺失保持可见。
  集成配置所必需的 API、记录 ID 等信息可以保留，不能按关键词批量删除。
- UI 扫描通过只证明已实现规则通过；交付时分别报告规则覆盖、剩余保留项和实际浏览器验收，不能宣称全库视觉或文案已自动验收。
- 普通保存、复制、刷新结果使用右上角自动消失的 `notification`；可能影响下一步判断、覆盖数据、
  不可逆结果或当前弹窗内必须阅读的失败使用居中的 `acknowledgement`，由用户确认或关闭。
- `FeedbackNotice` 只承载仍然成立、且需要留在上下文中的条件、引导或恢复入口；禁止用它把一次性
  成功/失败结果直接塞进页面、抽屉或弹窗内容框。
- 可处理的问题必须提供邻近操作入口；不能只显示计数或临时通知。
- 已提交筛选与尚未提交的输入分开表达；空状态必须基于真实查询条件。
- `DataTable`、`DatePicker`、反馈、覆盖层、状态和数值展示遵守 UI Contract。
- 所有可滚动公共表面使用 `ds-scrollarea`，不得暴露未统一的浏览器原生滚动条。

完整 UI 规则与验收清单见 [`UI_SYSTEM_CONTRACT.md`](../UI_SYSTEM_CONTRACT.md)。

## 5. 高冲突文件

以下文件承担全局组合或公共 seam，同一变更中只由主集成人维护：

- `frontend/src/App.tsx`
- `frontend/src/app/routes.ts`
- `frontend/src/design-system/layout/Sidebar/reservedCenters.ts`
- `frontend/src/design-system/layout/Sidebar/Component.tsx`
- `frontend/src/design-system/index.ts`
- `frontend/src/design-system/components/index.ts`
- `frontend/src/design-system/primitives/index.ts`
- `frontend/src/design-system/styles.css`
- `frontend/src/design-system/tokens/tokens.css`
- `frontend/src/features/core/CorePages.tsx`
- `frontend/src/features/product/ProductDetailPage.tsx`
- `backend/src/app.ts`
- `backend/src/db/repositories/postgresRepositories.ts`

并行工作仅用于写集不相交的独立工作流。探索和评审可以只读并行；不得让多个实现者同时修改同一高冲突文件。

## 6. 提交与发布矩阵

### 阶段与交付终点

用户指定终点后，沿下列顺序补齐必要前置步骤；已授权且门槛满足的阶段自动继续。只读盘点、文档修改或分支备份等明确较小范围优先，不据此扩展为生产发布。

| 阶段 | 进入下一阶段的条件 |
|---|---|
| 整合已完成相关改动 | 核对基线、提交依赖与文件归属，只纳入本次已完成且授权的内容；进行中的其他任务保持隔离 |
| 自动测试 | 执行统一门禁；同版本有效记录按[验证记录与复用](#验证记录与复用)核对，合并或追加修改后补验证 |
| 必要人工/业务验收 | 可运行改动完成本地真实旅程及必要独立评审；需要业务口径或人工审批时明确等待，纯文档只做链接、命令与事实核验 |
| 本地提交 | 精确暂存本次文件，记录完整 SHA，提交后核验相同内容的验证记录 |
| 同提交部署 | 目标环境和范围已获授权，完成服务端预检、备份及容量检查，使用不可变 SHA 发布入口 |
| 线上验证 | 依据 release.json 核对组件实际版本、健康、资源哈希和受影响业务行为；失败保留证据，按恢复规程处理 |
| GitHub 推送 | 将已验证目标提交推送约定 GitHub 分支，并回读远端 SHA；不默认强推或删除分支 |

用户说“push 到 GitHub”时，按上述已约定链条完成；明确“只推分支备份、不部署”时仅完成相应范围的检查、提交和推送。用于服务器取代码的**部署仓库传送**是部署前置动作，区别于链条末尾的 **GitHub 推送**；每次先核实 remote 用途，不能凭 `origin` 名字猜测。服务器断连后先核查原进程、锁与发布记录，再决定是否续接；环境转移交接提交或可审查补丁，不重新启动同一发布。

这份流程不是新的生产授权。具体环境、范围或外部影响超出现有授权时，说明推荐动作和原因，集中询问一次；强制审批、恢复确认及工具安全限制不能跳过。未获授权的后续阶段只列为下一步。

### 按变更范围验证

| 改动范围 | 数据库备份 | 发布前附加验证 |
|---|---|---|
| 仅文档 | 不需要 | 文档链接、事实来源与 `check-all.sh` |
| 纯前端 | 不需要 | 角色旅程、本地浏览器验收、生产 bundle 标记 |
| 后端但不改 schema/数据流 | 视风险决定 | 受保护接口 401/403、健康检查、关键 API 冒烟 |
| schema、数据修复、导入或实时数据流 | 必须 | `pg_dump -Fc` 且 `pg_restore --list` 验证，变更前后核数 |
| 依赖、Docker 或运行时 | 视数据影响决定 | `staging-build.sh`、Compose 配置、容器和数据库健康 |

发布使用 Git checkout：精确暂存目标文件、提交、推送部署仓库、服务器 `git pull --ff-only`。在服务器上先读取并人工核对待发布的完整 40 位 commit SHA；工作树必须完全干净，且 `HEAD` 必须恰好等于该 SHA。已有环境的生产/预发式应用更新只能使用 `bash scripts/staging-release-up.sh <full-40-character-commit-sha> [--scope auto|frontend|backend|all]`：它会在读取部署环境或执行任何 Compose/网络操作前失败关闭地验证上述条件与 HMAC 发布证明（`RELEASE_ATTESTATION_FILE`/`--attestation`，SHA、签名、时效不符即拒绝；首次 bootstrap 免证明须显式 `CONFIRM_BOOTSTRAP_WITHOUT_ATTESTATION=YES`），再通过 `git archive` 从批准 SHA 创建临时不可变构建上下文，随后才运行环境预检、按线上各端版本计算范围、构建和启动。上线核验同时检查 `/live` 存活与 `/health` 数据库就绪。首次建立发布基线使用联合发布；其后默认自动选择变化端。每端镜像和容器分别记录自己的真实源 SHA，未更新端保留原容器/镜像身份；选中 backend 时自动完成 PostgreSQL custom-format 备份及校验，发布过程不重建 PostgreSQL。范围判定、版本兼容、失败恢复与独立核验见 [前后端选择性发布](component-releases.md)。`cogentia-staging` 直接从可变 Git 工作树运行 `staging-up.sh` 会被拒绝；该入口只保留给隔离的 `cogentia-local`。发布后分别验证：

1. 本地、远端和服务器提交一致。
2. PostgreSQL、backend、frontend 容器状态正确，每端源版本、镜像和容器身份符合本次发布记录。
3. 内部与公网健康检查成功。
4. 公共页面返回 200，受保护接口未登录返回 401。
5. 变更后的静态资源或 API 行为已实际生效。

服务端只读预检与上线核验统一使用 `scripts/release-verify.mjs`。示例中的路径须按目标实际入口填写，域名和环境文件保持在私有运维配置中：

```bash
# 先在原验证机器核对本机记录与提交；随后在服务器运行其余命令：
node scripts/release-verify.mjs local "$release_sha"
node scripts/release-verify.mjs preflight "$release_sha" --env-file "$deploy_env"
# 按上面的授权、备份矩阵和不可变发布入口完成部署后：
node scripts/release-verify.mjs postflight "$release_sha" \
  --env-file "$deploy_env" --release-record "$release_record" --base-url "$public_origin" \
  --health-path /cogentia/health --page-path /cogentia/ \
  --protected-path /cogentia/api/products --public-asset-prefix /cogentia/
```

`local` 委派本机 `check-all.sh --verify-sha`；预检核对完整 SHA、干净 checkout、环境和 Compose 配置；上线核验通过本次 `release.json` 独立检查各端实际容器、镜像及版本身份（未提供记录时仅接受两端同一 SHA）、数据库/后端健康、公共健康页、页面、未登录接口 401，并从 HTML 提取 JS/CSS 校验状态与类型。上线核验必须提供正确的 `--public-asset-prefix`，把公网文件与 frontend 容器内文件逐项比对 SHA-256，避免仅凭 200 将旧资源误判为已发布。隔离本地验收可用 `--service-prefix` 选择本任务独立命名的三个服务，默认对应 `postgres/backend/frontend`。该入口不推送、不备份、不部署、不修改业务数据；数据核数、受影响 API/业务旅程及本地/远端 SHA 一致性仍按本次范围验收。

GitHub Actions 位于 `.github/workflows/ci.yml`，作为 GitHub 镜像或未来 GitHub 主仓库的只读质量门禁：PR/`main` push 通过 `verification-ci.mjs` 按同一权威清单分为 verification、frontend、backend 三组并行执行；动态新增的脚本回归自动进入 verification，根目录审计也在其中。CI 分组拒绝未知和跨组检查依赖，前端安装/检查两阶段之间只插入浏览器安装；检查前校验本 job 的安装阶段摘要。摘要只表示本 job 的前一步结果，不是发布收据。夜间及手动触发运行完整 `check-all.sh --fresh`。它不保存生产密钥、不运行 SSH，也不执行部署。当前权威 `origin` 为私有服务器裸仓库，因此在 GitHub 成为合并入口并启用 `main` 分支保护前，Actions 结果只能提供可追溯验证，不能被描述为不可绕过的发布门禁。

服务器地址、密钥、端口、Nginx 片段和私有运维记录不得写入仓库。

销售归属功能首次发布到已有数据库时，普通种子不会覆盖现有角色权限。完成并校验 PostgreSQL 备份后，必须对精确目标库显式执行：

```bash
CONFIRM_SALES_ATTRIBUTION_ROLE_UPDATE=YES \
VERIFIED_POSTGRES_BACKUP=/absolute/path/to/verified.dump \
bash scripts/apply-sales-attribution-roles.sh --apply
```

该事务仅为销售助理、系统管理员、财务和销售角色追加或移除销售归属/月结权限，并写入操作日志；重复执行不会重复改写。

销售月度统计中心首次发布到已有数据库时，普通种子不会覆盖现有角色权限。完成并校验 PostgreSQL 备份后，必须对精确目标库显式执行：

```bash
CONFIRM_SALES_MONTHLY_STATS_ROLE_UPDATE=YES \
VERIFIED_POSTGRES_BACKUP=/absolute/path/to/verified.dump \
bash -lc 'cd backend && npm run maintenance:grant-sales-monthly-stats-roles -- --apply'
```

该事务仅为电商经理、销售助理、财务、系统管理员追加查看+维护权限，并为主管、销售、市场经理追加查看权限；若角色 `visiblePages` 不是 null，还会补上 `sales.sales-monthly-stats`。重复执行不会重复改写。

润佳出库模板升级到 V3 时，普通种子不会覆盖已有金额规则或操作员选择的当前模板。发布到既有数据库必须先完成 `pg_dump -Fc` 备份并用同主版本 `pg_restore --list` 校验，然后对精确目标库先预演、再显式应用：

```bash
cd backend
npm run maintenance:update-runjia-amount-mapping

CONFIRM_RUNJIA_AMOUNT_MAPPING_UPDATE=YES \
VERIFIED_POSTGRES_BACKUP=/absolute/path/to/verified.dump \
npm run maintenance:update-runjia-amount-mapping -- --apply
```

该事务只接受系统当前三字段身份，或已核实的旧润佳身份（“原始单号 + 子单原始单号 + 货品编号”）；其他人工字段映射会拒绝执行并要求在界面中显式处理。对可识别旧模板，它会收敛到 `Sheet1`、当前三字段身份（系统单号、明细子单号、货品编号）和“订单支付金额”，并为既有金额规则追加新版本、写入操作日志；不会改写历史模板或历史出库明细。应用后必须重新读取三份实际润佳文件，核对行数、三字段身份、订单支付金额和包裹金额口径。

## 7. 完成定义

月度出库对账使用独立的 `reconciliation.*` 权限，不能通过授予报价或出库导入权限替代。
导入必须保留人工对账记录：整月或日期范围覆盖只要命中人工记录就返回 409，历史的删除数量确认参数也不能放行；操作员应使用增量导入。
增量和范围覆盖均在原有事务与月份级并发锁内比较已对账明细及完整包裹的财务依据。数量、原始金额、日期、货品映射、店铺/订单/快递身份或包裹成员变化会取消整个批次；不能把旧人工金额静默套到新依据上。
相同财务依据的重复上传、普通来源说明/出库单号更新和无关包裹新增仍可写入。需要修正已对账原始依据时，必须通过另行设计的可审计更正流程处理，不能以清空记录或旧删除确认绕过保护。
已有环境升级时，在已验证的 PostgreSQL 备份之后先执行
`bash scripts/grant-reconciliation-roles.sh` 只读预演，再设置
`CONFIRM_RECONCILIATION_ROLE_UPDATE=YES`、`VERIFIED_POSTGRES_BACKUP` 并传入 `--apply`。
该操作为销售助理和系统管理员补齐本页能力；其他角色仅按原有生效范围追加兼容权限，
保留已有授权和页面限制。重复执行不重复改写。手工包裹拆分写接口已停用，历史读取保持兼容。

本地对账验收使用 `npm run fixture:reconciliation:local`（在 `backend` 执行）。
它要求显式 `CONFIRM_LOCAL_RECONCILIATION_FIXTURE=YES`、`COMPOSE_PROJECT_NAME=cogentia-local`、
回环地址、`PGDATABASE=cogentia-reconciliation-local` 和回环 `API_BASE_URL`；
`LOCAL_RECONCILIATION_FIXTURE_OUTPUT` 指定权限为 0600 的本地凭据文件。脚本只对基础数据
和首个管理员调用启动接口，其余示例通过受权 HTTP API 创建；重复运行保留账号并复用示例。
凭据文件不进入版本控制。

只有同时满足以下条件，任务才算完成：

- 修改位于正确模块，公共复杂度没有泄漏到调用方。
- 用户旅程完整，角色入口、权限、状态、反馈和恢复动作一致。
- 前后端安全边界未被弱化，真实数据未被无授权改写或删除。
- 最小回归与整库门禁通过，必要的独立评审已完成。
- 需要本地验收的改动已准备相关示例数据，受影响用户旅程已通过真实浏览器/API 验收；已提供场景说明、验收地址及资源清理状态。默认停止本任务临时服务并提供启动方式；用户明确需要继续预览时保留服务并提供当前可访问入口。
- 提交只包含本次范围；部署请求已完成线上提交、健康和行为验证。
- 活文档与当前实现一致，历史报告没有被改写成运行指令。

### 本地验收直接进入与角色切换

本地功能验收默认使用已明确启用的角色预览入口：打开页面自动以本地示例管理员进入，顶部“验收角色”可切换真实示例账号。切换通过正式登录 API 建立会话，页面权限、字段脱敏和写权限仍由真实后端校验；不得通过前端伪造角色或放宽后端授权。界面顶部一直标明当前角色，限制角色也能从该入口切回管理员。

仅在需要检查登录流程时使用顶部“测试登录页”（`?previewLogin=manual`）；登录页可“返回管理员预览”。本地退出也进入手动登录模式，不自动重新登录。刷新普通预览页面会恢复默认管理员。

配置明确默认关闭：准备本地验收账号后，在不入库的 `frontend/.env.local` 设置 `COGENTIA_LOCAL_PREVIEW_CONFIG` 为私有账号清单的绝对路径。清单必须保存在仓库和 Web 静态目录之外，权限为 0600；口令只由本地开发服务器读取，不嵌入客户端、不入日志或仓库。开发服务器只绑定回环地址，并检查请求来源；生产构建与 preview 服务均不加载此入口。自动化登录金丝雀显式禁用它，继续测试完整登录流程。

准备脚本及参数见 `backend/scripts/prepare-local-preview-accounts.ts`；它必须显式启用、验证 `COMPOSE_PROJECT_NAME=cogentia-local`、`PGDATABASE=cogentia-reconciliation-local`、回环地址及已有对账 fixture 账号清单，再通过正式 API 创建合成角色账号，禁止连接预发/生产。交付本地页面时必须直接进入已登录的业务页面，不能弹出登录页或要求用户输入验收账号密码。启动或重启验收服务时必须启用这份私有配置，实际确认首次打开、刷新和重新打开均自动进入已登录状态；自动登录失败先修复，不把登录页当作可交付入口。

### 仓库店铺历史归属纠正

店铺匹配维护与出库导入共用实际生效解析：仓库映射优先，其次无歧义的别名/店铺编码，再其次唯一精确店名；歧义保持待匹配。不能只因缺少仓库专属映射就显示未匹配。

匹配保存纠正该仓库、对应来源编码的有效历史出库归属，包括历史上曾锁定的月份。保存前确认影响范围，带回读的 expectedShopId 防陈旧覆盖；后端在仓库、订单、月份级并发锁及同一事务中完成映射、出库、销售重聚合与归属更正。warehouse_shop_corrections 保存操作人与原始归属、历史月结快照证据和更正批次；相关对账快照追加版本，月结记录保持只读。普通业务写入不再受历史月结状态限制。

平台订单、独立上传的销售月统和独立提成快照属于独立来源，不得根据仓库编码猜测迁移。目标店铺缺平台来源时，销售状态应真实回到待平台数据，不能伪造入账。已有退款关联或目标销售归属冲突时整笔返回 409，保留原记录及未保存草稿。


### 出库可靠性修复的回归与发布

- 定向 PostgreSQL 回归：`cd backend && npm test -- tests/mcp-outbound.test.ts tests/integration-api-keys.test.ts`。包含 10 万行月份内的单日/货品查询、数据库分页、跨日多货品包裹、仓库隔离与 revision 变化、凭证持有人停用/降权/页面与 API 读取权限撤销。随后仍执行 `bash scripts/check-all.sh`，不能用定向通过替代整库门禁。
- 真实本地验收检查新导入不恢复虚假批次、缺日期/映射/检查失败的明确入口、明细首屏、归属面板、异常乱序/失败/修复返回及自动登录的首次打开/刷新/重新打开。安全例子与数据库必须属于隔离本地环境，保留样例以供复查。
- 本次包裹查找新增 active 行规范化订单号 hash 索引；查询与迁移共用 `db/outboundPackageSql.ts`。只增索引，不重写业务行；后台迁移建索引期间可能等待现有写事务，部署须按既有备份和精确 SHA 流程执行并观察数据库与服务健康。
- 发布前将本轮修改与原有未提交草稿逐项区分。未确认的其他草稿不得整体暂存或随部署发布；最终 SHA 必须通过有效验证记录核验。发布后检查新增索引、持有人权限边界、跨仓读取范围、真实资源版本和覆盖提示，保留原始数量金额及历史记录的核数证据。
- 应到仓库、业务日、截止时间与零业务确认规则尚未配置，正式全仓日报门槛保持未核验。该限制须出现在页面、MCP 和报告正文，后续设计需业务确认，不能将 observed 覆盖提升为 complete。
