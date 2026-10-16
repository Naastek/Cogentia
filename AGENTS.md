# AGENTS.md — 工程契约（强制）

适用于本仓库（凝识零售业务操作系统）的所有自动化代理与贡献者。详细背景见 [CLAUDE.md](CLAUDE.md)；本文件是不可违反的硬约束清单。

## 文档与事实来源
- 日常开发、评审和发布流程统一见 [docs/development-standards.md](docs/development-standards.md)；当前架构见 [docs/architecture.md](docs/architecture.md)；UI 分层见 [UI_SYSTEM_CONTRACT.md](UI_SYSTEM_CONTRACT.md)。
- `frontend/src/app/routes.ts` 是前端声明式路径、路由元数据和发布状态的权威来源；页面可见性/访问还必须结合角色 `visiblePages`、路由角色门和 `backend/src/auth/pagePermissionMap.ts` 的有效权限投影。`backend/src/app.ts` 与后端测试是运行时 HTTP 契约和最终授权边界。
- `docs/reports/`、`docs/superpowers/` 与 `.superpowers/` 是历史证据，可能包含旧 SQLite、旧路由或阶段性计划；不得把它们当作当前运行指令。

## 数据安全
- 迁移（`backend/src/db/migrate.ts`）默认路径只许新增表/列/索引，**不得 DROP/DELETE/重写用户数据**；一次性修复必须显式开关 + 默认关闭 + 先备份。
- 种子（`backend/src/db/seed.ts`）只许补齐缺失基础数据（`ON CONFLICT DO NOTHING` 或空表判定），**不得覆盖/污染已有业务数据**。
- 产品、商品 SKU、财务、成本、价格、利润、提成、导入和月结相关业务数据默认只允许归档；已归档且后端确认无引用/草稿态的数据，才允许二次确认后物理删除。
- 备份不是删除池；不得把仍有业务引用的数据从主库物理删除后只留在 PostgreSQL 备份中。
- 禁止 `git reset --hard`、`git checkout -- <file>`、删除或重置用户数据库，除非用户明确要求。

## 后端边界（不可只做前端）
- 财务/成本/报价/利润/提成/费用/月结写入：金额、数量、比例必须后端校验（有效数字、非负、范围），多表写入用事务。
- 月结锁定后，普通业务写入必须返回 409；新增按月写接口必须接入锁检查。仓库店铺错误匹配的专用历史纠正是明确例外：允许纠正已锁定月份的店铺归属，但必须同事务保留更正前的记录及锁月快照、重算关联投影，且不得解锁月份、改变原始数量金额或修改独立平台订单来源。退款关联或销售归属冲突必须整笔回滚。
- 权限在后端 `requirePermission` 强制；读写权限分离，敏感字段按 `*.field.view` 脱敏。

## 对外读取与页面状态
- 个人 API Key 每次调用须校验创建人、角色启用状态、当前有效 `api.view`、用途页面及数据/字段权限；有效 scope 取已授予与当前可授予的交集，不修改凭证历史授权记录。
- 出库读取可按明确仓库隔离待确认/重聚合批次；全仓、未知仓库和跨仓销售投影保持保护，分页继续核验数据 revision。查询限额只计算目标明细及必要同月包裹上下文，不得裁掉包裹关联行或用缺失金额补零。
- 已观察到的导入数据不等于应到数据齐全。缺少应到仓库、业务日和截止规则时，UI 与 MCP 必须标明覆盖未核验、不可作为正式全仓日报；不得把无记录解释成已确认零出库。
- 异步筛选和详情仅接受最新请求；加载、失败和成功空数据分别呈现。来源修复返回须恢复筛选与选中记录并读取最新状态。

## 架构边界
- Cogentia 是模块化单体，不拆成多 App；跨页面复用优先进入 `business-components`、`design-system` 或 `lib`。
- Design System 不得依赖 `features`、`app` 或 `api`；需要应用行为时在 Design System 定义小接口，由 `app` 注入生产 Adapter。
- 业务、App、Lib 与 API 生产代码只允许从公共 `@ds` 接口调用 Design System，禁止 `@ds/*` 深层导入。日期、月份和日期范围选择统一使用自研 `DatePicker`；禁止在 Design System 外使用 native `input[type=date|month|week|time|datetime-local]`。时间选择使用公共 `DatePicker mode="time"`；周或日期时间整体选择需要时必须先扩展 Design System 再调用。
- Feature 不得深层导入其他 Feature；Business Component 不得依赖 Feature 实现。
- Repository/Workflow 不得依赖 Express；Repository 不得反向依赖 `app.ts` 或 middleware。
- 不得新增文件依赖循环或修改 `scripts/verify-architecture.mjs` 来放行具体违规；确需例外必须说明理由、范围和退出计划。

## 敏感信息
- 成本/价格/利润/提成/佣金/密钥不得出现在普通响应、写入响应、导出文件、审计日志读取结果中（除非具备对应查看权限）。
- 明文密码、口令哈希、令牌不得进入审计日志或任何响应。
- 前端令牌**只存当前文档或 SharedWorker 的易失内存**；`sessionStorage` 只允许保存不含令牌的标签页标识，禁止用 `localStorage`/`sessionStorage`/cookie 持久化令牌。

## 配置与部署
- 生产/预发必须拒绝默认、弱、占位 `AUTH_SECRET`（≥32 字符）；`config.ts` 与 `scripts/require-staging-env.sh` 占位名单保持一致。
- PostgreSQL 备份必须使用 `pg_dump -Fc`，落盘后用 `pg_restore --list` 校验；恢复前先停服并显式确认。
- 升级 Node/Docker/PostgreSQL/依赖必须同步重跑前后端 build+test 并验证容器与数据库健康检查。

## 流程
- 默认在 Mac 对应项目目录的独立 worktree 开发；用户明确指定云端或任务环境适配要求云端时才选择云端。开始先只读核对 worktree、分支、HEAD、dirty 状态与用途，保留其他任务修改；同一任务固定执行环境，转移通过提交或可审查补丁交接，不因断连重复启动任务或服务。
- 用户指定交付终点时，按 [阶段与交付终点](docs/development-standards.md#阶段与交付终点) 自动补齐前置步骤。默认链条为整合已完成相关改动 → 自动测试 → 必要人工/业务验收 → 本地提交 → 同提交部署 → 线上验证 → GitHub 推送；明确只推分支备份、不部署时遵守较小范围。
- 已授权阶段满足门槛后自动继续；超出范围的操作先说明建议与影响并询问一次。必须的审批、安全限制、备份和恢复确认照常执行；文档不授予无限生产权限，无法满足门槛时报告具体阻塞，不把未验证阶段写成完成。
- 每次改动完成后运行 `bash scripts/check-all.sh`；保留架构、UI 契约、前后端 `typecheck` + `test` + `build` + `lint`、浏览器金丝雀与 `npm audit` 0 漏洞门禁。脚本按源码、依赖内容、工具环境和构建产物核验并复用有效结果，浏览器金丝雀与漏洞审计当次执行；同一份已验证代码进入提交/部署阶段时按 [验证记录与复用](docs/development-standards.md#验证记录与复用) 核验记录，不重复整库检查。失败、过期或输入变化由脚本使记录失效。
- 验证提速的影子计划只用于观察，不能据此跳过检查或授予发布资格；未知依赖按全量处理。环境差异只记录变量名和变化类型，不记录值；测试 fixture 只能复用同一合成用户的真实强哈希，不能共享可变用户/数据库状态或削弱生产认证。当前入口和证据边界见 [验证记录与复用](docs/development-standards.md#验证记录与复用)。
- 每次可运行的代码、配置或业务行为改动完成后，必须完成本地 PostgreSQL、backend 和 frontend 的真实浏览器/API 冒烟；优先复用已确认环境隔离、版本及配置符合本次验收要求的服务，缺少时再启动，避免每个任务重复开启。不得只以单元测试、build、静态截图或“命令可运行”代替本地验收。无法复用且端口冲突时改用空闲端口，不得终止无关进程。纯讨论、只读检查和纯文档修改不要求启动本地服务。
- 验收完成后默认停止本任务启动的临时服务、关闭或释放本任务浏览器会话，并确认进程退出、端口释放；只有用户明确需要继续预览时才保留。复用的服务、其他活跃任务资源及用户浏览器不得关闭；本任务独占的临时 PostgreSQL 可停止，但必须保留数据库卷、示例数据和备份。不得为清理服务删除或重置数据库；归属不明或仍被使用的资源先保留并报告。
- 本地验收必须在隔离的 `cogentia-local` 数据库中准备与本次改动直接相关、可供用户检查的示例数据，并实际走通受影响的用户旅程。示例数据只能通过正式受权 API 或显式、默认关闭的本地验收 fixture 脚本创建；不得扩大普通启动 seed 的业务数据范围，不得写入 staging/生产，不得包含真实敏感数据，也不得绕过权限、后端校验、事务或月结锁。
- 所有交付给用户的功能验收页面必须已登录：启动时启用现有本地角色预览入口，使用正式登录 API 建立示例账号会话，并实际确认首次打开、刷新和重新打开都直接进入业务页面。不得交付登录页或让用户输入验收账号密码；认证失败须先修复。检查登录流程的自动化测试保留明确的手动登录模式，不作为用户验收入口。
- 需要本地验收的改动，交付时必须给出验收时使用的本地 URL、健康检查结果、示例数据的名称/标识与检查路径，以及实际验证结果和资源清理状态。服务已停止时明确标注，并提供可复现的启动方式；用户要求继续预览时提供当前可访问的 URL。验收通过后的正常停服不影响完成状态；若环境阻塞导致服务、示例数据或旅程未验证，任务不得宣称完成，必须明确报告阻塞项。
- Critical/High/Medium 修复必须附最小回归测试。
- 禁止为通过测试而弱化安全/校验/脱敏边界。
- 危险/对外/不可逆操作须在明确授权范围内执行；已有具体授权不重复索取，范围变化或必须的专项确认仍须取得。
- 只更新活文档；历史报告和计划默认保留原始时间语境，除非明确要求勘误。

## 校验命令
```bash
# 架构 + frontend + backend
bash scripts/check-all.sh

# 编排结构（仅用于本地校验，不是部署密钥）
POSTGRES_PASSWORD=verification-only-password \
AUTH_SECRET=verification-only-auth-secret-32-characters-minimum \
docker compose -f docker-compose.staging.yml config --quiet
```

## 共享主机备份运维

涉及共享备份、容量或日志维护时先读 [运维源码边界](docs/shared-maintenance-tools.md) 和 [发布备份保留规则](docs/release-backup-retention.md)。保留七天每日副本与发布恢复点保护；配置已保存不代表运行容器已生效。数据库日志配置需另行安排逐服务中断并验收。不得未经逐项授权删除 Trada 特殊历史备份；异地/付费存储与外部告警目标须按已授权范围实施。
