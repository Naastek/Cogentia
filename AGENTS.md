# AGENTS.md — 工程契约（强制）

适用于本仓库（凝识零售业务操作系统）的所有自动化代理与贡献者。详细背景见 [CLAUDE.md](CLAUDE.md)；本文件是不可违反的硬约束清单。

## 文档与事实来源
- 日常开发、评审和发布流程统一见 [docs/development-standards.md](docs/development-standards.md)；当前架构见 [docs/architecture.md](docs/architecture.md)；UI 分层见 [UI_SYSTEM_CONTRACT.md](UI_SYSTEM_CONTRACT.md)。
- `frontend/src/app/routes.ts` 是前端声明式路径、路由元数据和发布状态的权威来源；页面可见性/访问还必须结合角色 `visiblePages`、路由角色门和 `backend/src/auth/pagePermissionMap.ts` 的有效权限投影。`backend/src/app.ts` 与后端测试是运行时 HTTP 契约和最终授权边界。
- `docs/reports/`、`docs/superpowers/` 与 `.superpowers/` 是历史证据，可能包含旧 SQLite、旧路由或阶段性计划；不得把它们当作当前运行指令。

## 数据安全
- 迁移（`backend/src/db/migrate.ts`）默认路径只许新增表/列/索引，**不得 DROP/DELETE/重写用户数据**；一次性修复必须显式开关 + 默认关闭 + 先备份。
- 种子（`backend/src/db/seed.ts`）只许补齐缺失基础数据（`ON CONFLICT DO NOTHING` 或空表判定），**不得覆盖/污染已有业务数据**；保留 `staging_seed_initialized` / 计数判定。
- 产品、商品 SKU、财务、成本、价格、利润、提成、导入和月结相关业务数据默认只允许归档；已归档且后端确认无引用/草稿态的数据，才允许二次确认后物理删除。
- 备份不是删除池；不得把仍有业务引用的数据从主库物理删除后只留在 PostgreSQL 备份中。
- 禁止 `git reset --hard`、`git checkout -- <file>`、删除或重置用户数据库，除非用户明确要求。

## 后端边界（不可只做前端）
- 财务/成本/报价/利润/提成/费用/月结写入：金额、数量、比例必须后端校验（有效数字、非负、范围），多表写入用事务。
- 月结记录为只读历史事实，不再锁定月份，不得再引入基于月结状态的 409 写入拦截。历史上曾锁定的月份快照仍可读取；所有财务功能继续遵循权限、校验、事务与审计约束。仓库店铺归属纠正须同事务保留更正前记录及历史快照证据、重算关联投影，不得改变原始数量金额或修改独立平台订单来源；退款关联或销售归属冲突必须整笔回滚。
- 权限在后端 `requirePermission` 强制；读写权限分离，敏感字段按 `*.field.view` 脱敏。
- 金额、状态、权限的口径在数据库、API 与界面三层保持一致；改其中一层时同步核对另两层。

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
- 明文密码、口令哈希、令牌不得进入审计日志或任何响应。新增敏感字段时同步更新 `app.ts` 的脱敏键集合。
- 前端令牌**只存当前文档或 SharedWorker 的易失内存**；`sessionStorage` 只允许保存不含令牌的标签页标识，禁止用 `localStorage`/`sessionStorage`/cookie 持久化令牌。

## 配置与部署
- 生产/预发必须拒绝默认、弱、占位 `AUTH_SECRET`（≥32 字符）；`config.ts` 与 `scripts/require-staging-env.sh` 占位名单保持一致。
- PostgreSQL 备份必须使用 `pg_dump -Fc`，落盘后用 `pg_restore --list` 校验；恢复前先停服并显式确认。
- 升级 Node/Docker/PostgreSQL/依赖必须同步重跑前后端 build+test，运行 `bash scripts/staging-build.sh`，并验证容器与数据库健康检查。

## 流程
- 默认在主工作区工作；并行任务确有文件冲突时才建 worktree，完成后整合并清理。开始前核对 `git status`，保留其他任务的未提交修改。
- 本地提交无需单独授权；用户说“合并”即包含提交和合并；push 与部署视为一组，需明确授权，阶段顺序与发布入口见 [阶段与交付终点](docs/development-standards.md#阶段与交付终点)。已授权阶段满足门槛后自动继续；必须的审批、备份和恢复确认照常执行，不把未验证阶段写成完成。
- 验证按风险分级：开发中跑相关测试；部署前跑 `bash scripts/check-all.sh`（复用规则见 [验证记录与复用](docs/development-standards.md#验证记录与复用)）；纯文档改动只核对链接和事实。
- 改动影响用户可见流程或后端行为时，在隔离的 `cogentia-local`（本地 PostgreSQL + backend + frontend）实际走通受影响旅程，优先复用已有服务。示例数据只通过正式受权 API 或显式、默认关闭的本地 fixture 创建，不扩大普通 seed，不写 staging/生产，不含真实敏感数据。交付本地页面时通过本地角色预览入口直接进入已登录状态，并给出验收地址和示例数据位置。纯文档、样式微调、测试与工具改动不需要本地验收。
- 验收后停止本任务启动的临时服务（用户要求继续预览除外），保留数据库卷、示例数据和备份；不关闭其他任务的服务或用户浏览器。
- 涉及数据、金额、权限、认证的修复补最小回归测试；其余改动不新增测试。禁止为通过测试而弱化安全/校验/脱敏边界。
- 只更新活文档；历史报告和计划保留原始时间语境，除非明确要求勘误。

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
