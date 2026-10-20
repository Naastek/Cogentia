# CLAUDE.md — 凝识零售业务操作系统 工程约束与指南

本文件是给在本仓库工作的 AI 代理与工程师的长期约束文档。**修改代码前必读，违反“硬约束”的改动一律不得合并。**

## 1. 项目概览

- 公司内部**正式使用**的简体中文业务系统（公司名“凝识”/Cogentia），1.0 进行中。
- 前端：Vite + React 19 + TypeScript（`frontend/`）。Token 仅存内存，路由与 RBAC 仅作展示门控，**真正的权限在后端**。
- 后端：Express 4 + PostgreSQL 17 + `pg` 连接池 + TypeScript（`backend/`）。
- 持久化：PostgreSQL。承载**真实生产数据**，必须按正式系统做备份与数据保护（见第 6 节）。
- 部署：单机 Docker Compose（`docker-compose.staging.yml`，文件名沿用 staging 仅为部署环境命名），前端 Nginx 提供静态文件并反代 `/api`。
- 架构形态：单体仓库中的模块化单体，不是多 App / 微服务。当前模块、依赖方向和 Adapter seam 见 [docs/architecture.md](docs/architecture.md)。
- 日常修改放置、用户旅程复查、评审和发布顺序统一见 [docs/development-standards.md](docs/development-standards.md)。

**模块开放状态：** 以路由声明、有效权限和能力开关分别判断；概览见 [README](README.md#当前主要路由)，逐模块依据与未验证项见 [功能状态与证据](docs/function-status.md)。`released` 是源码声明，不是线上发布凭证。环境选择和交付终点遵循 [AGENTS.md](AGENTS.md) 与 [开发流程](docs/development-standards.md#阶段与交付终点)。

## 2. 必跑校验命令（每次改动后）

后端（`cd backend`）：

```bash
npm run typecheck   # tsc，0 error
npm test            # vitest，全绿
npm run build       # tsc 产出 dist/
npm run lint        # eslint --max-warnings=0
npm audit           # 期望 0 vulnerabilities
```

前端（`cd frontend`）：

```bash
npm run typecheck && npm test && npm run build && npm run lint && npm audit
```

整库一键：`bash scripts/check-all.sh`。该命令先运行架构检查器测试和生产源码扫描，再执行前后端全部门禁；不要用单独跑某个 package 的测试替代最终整库校验。

部署相关：为 Compose 提供校验用的 `POSTGRES_PASSWORD` / `AUTH_SECRET` 后运行 `docker compose -f docker-compose.staging.yml config --quiet`；改动 Dockerfile/依赖/Node 版本时必须运行 `staging-build.sh` 验证镜像可构建。`cogentia-local` 可用 `staging-up.sh` 启动；`cogentia-staging` 必须使用 `staging-release-up.sh <完整 40 位 SHA>` 从不可变 commit 归档构建，再验证 `/live`、PostgreSQL-backed `/health` 和受保护 API。

## 3. 架构关键事实（改前先了解）

- 前端路径与发布状态：`frontend/src/app/routes.ts` 是声明式事实来源；实际页面访问还要同时经过角色 `visiblePages`、路由角色门和后端有效权限投影。旧路由使用客户端 replace 重定向，后端仍是最终授权边界。`App.tsx` 负责应用组合，不应成为通用 UI 或业务规则的归宿。
- 前端依赖方向：`features` 组合 `business-components` / `design-system`；Design System 不得依赖 `features`、`app`、`api`。需要 base path、表格偏好等应用能力时，由 `app` 通过 Adapter/Provider 注入。
- Design System 的公共 seam 是 `@ds`；生产调用方不得使用 `@ds/*` 深层导入。日、月和范围选择统一调用自研 `DatePicker`，Design System 外禁止 native temporal input；周、时间和日期时间形态需要时先在 Design System 内扩展。
- 后端路由与权限：`backend/src/app.ts` 负责 HTTP 组合。业务路由必须通过 `requirePermission` / `requireAnyPermission`（`backend/src/middleware/rbac.ts`），并拦截 `passwordResetRequired` 用户。
- 鉴权：自定义 HMAC-SHA256 令牌（`backend/src/auth/token.ts`），claims 含 `tokenVersion`（改密码后递增使旧 token 失效）与 `jti`（登出吊销，内存集合）。口令用 scrypt（`backend/src/auth/password.ts`）。
- 数据与业务层：`backend/src/db/repositories/postgresRepositories.ts` 承担参数化 SQL 和数据投影；`backend/src/workflows` 承担导入、退款、销售、对账、月结等跨表业务流程。Repository/Workflow 不得依赖 Express。
- 事务：多语句写入必须绑定同一 `pg` client；读改写按业务键使用 `FOR UPDATE`、事务 advisory lock 或 SERIALIZABLE 重试，禁止事务外 check-then-write。
- 月结历史：`trialWorkflows.ts` 保留 `isSettlementMonthLocked` 只读历史状态查询、`getMonthCloseBatch` 与提成快照能力；月结 GET 和预检继续提供，创建/锁月操作已移除，历史状态不再拦截业务写入。
- 敏感字段脱敏：`app.ts` 中 `sanitizeQuoteRows` / `sanitizeProfitRecord` / `sanitizeProductDetail` / `sanitizeAuditPayload`，按查看者权限在响应（含写入响应、审计日志读取）层做。
- 页面-权限抑制：`backend/src/auth/pagePermissionMap.ts` 是权威映射；每请求按角色 `visiblePages` 计算生效权限，角色管理与用户管理同样受页面范围限制。未映射权限及有效操作所需的查看依赖仍按映射规则保留。修改岗位默认值、角色授权或用户分配前，阅读 [角色与权限](docs/roles-and-permissions.md)。
- 迁移与种子：`backend/src/db/migrate.ts` 只做加法式表/列/索引迁移；`backend/src/db/seed.ts` 幂等补齐角色、权限和两条基础仓库主数据，使用 `ON CONFLICT DO NOTHING` 保留已有业务值。
- 产品与货品：产品是产品中心维护的实际产品，成本、价格、单位和库存绑定均关联到产品；货品是产品在仓库履约时对应的出库身份，由一个或多个产品及数量组成。两者分别使用各自的维护负责人。
- 编号与导入：货品的正式标识是货品编号，不存在店铺专属 SKU。`/api/products` 与 `/api/goods` 分别维护产品和货品。出库导入遇到未知编号时，使用仓库提供的同一个货品编号建立待校正货品和持久化校正任务；销售侧可继续查看货品销量并维护组成。若缺少产品，销售侧只生成内部申请编号，产品经理必须在产品中心分配正式产品编码；申请编号不得写入产品、库存或成本事实。
- 架构守卫：`scripts/verify-architecture.mjs` 使用 TypeScript AST 检查静态/动态导入、字面量 `require`、跨层依赖和文件循环；豁免默认必须为 0。

## 4. 硬约束（不可违反）

1. **迁移不得破坏数据**：`migrate.ts` 只能新增表/列/索引；默认路径下不得 `DROP`、`DELETE`、`UPDATE` 或重写用户数据。任何一次性修复都必须移入独立维护脚本，默认只读预演，并在执行前要求精确确认和经 `pg_restore --list` 校验的 `pg_dump -Fc` 备份。
2. **种子只补缺失基础数据**：`seed.ts` 只能用 `ON CONFLICT DO NOTHING` 或在“表为空/全新库”判定下补齐角色、权限、字典等基础数据，**不得覆盖或污染已有业务数据**；新增种子逻辑必须保留 `staging_seed_initialized` / 计数判定。
3. **财务写入必须后端校验 + 事务**：财务、成本、报价、利润、提成、费用、月结相关写入，金额/数量/比例必须在后端校验（有效数字、非负、范围），且多表写入用事务包裹。前端校验只是体验，不构成边界。
4. **月结历史只读**：月结记录和快照保留为历史事实，历史上曾锁定的月份快照仍可读取；不再提供创建月结、锁月或解锁操作，不得重新引入基于月结状态的 409。报价、费用、校正、归属、提成等财务功能保留，写入仍须满足权限、数值校验、事务与审计要求。
5. **敏感字段不外泄**：成本、价格、利润、提成、佣金、密钥等敏感字段不得出现在普通 API 响应、写入响应、导出文件、审计日志读取结果中——除非查看者具备对应 `*.field.view` / 管理权限。新增敏感字段时，必须同步更新 `app.ts` 的脱敏键集合。**明文密码、口令哈希、令牌一律不得写入审计日志或任何响应。**
6. **Token 不得持久化**：前端只允许将令牌保存在当前文档或 SharedWorker 的易失内存（见 `frontend/src/api/client.ts` 与 `volatileSessionBridge.ts`）。`sessionStorage` 只能保存不含令牌的标签页标识；**禁止** `localStorage` / `sessionStorage` / cookie 持久化令牌（已有回归测试守护）。
7. **生产/预发拒绝弱密钥**：`AUTH_SECRET` 在 production 下必须非占位、≥32 字符（`backend/src/config.ts` 的 `resolveAuthSecret`，以及 `scripts/require-staging-env.sh` 预检；两处占位名单需保持一致）。不得在生产放行默认/占位密钥。
8. **PostgreSQL 逻辑备份**：备份必须使用 `pg_dump -Fc`，并在落盘后用 `pg_restore --list` 校验档案（见 `scripts/backup-postgres.sh`）。恢复前必须停服并使用 `scripts/restore-postgres.sh` 的显式确认流程。
9. **校验全绿**：每次改动完成后通过 `bash scripts/check-all.sh`；验证记录的有效期、失效条件和提交/部署复用方式见 [开发规范](docs/development-standards.md#验证记录与复用)。保持前后端检查覆盖与 `npm audit` 0 漏洞。
10. **Critical/High/Medium 修复必须带回归测试**：安全/数据一致性类修复，必须新增能复现问题、并在修复后转绿的最小测试。
11. **依赖与运行时升级需同步验证**：升级 Node（Dockerfile `node:24-slim`）、PostgreSQL/Docker 基镜像或依赖时，必须同时重跑前后端构建/测试并验证容器与数据库健康检查。
12. **不弱化边界换测试通过**：禁止为了让测试过而放宽校验、脱敏或权限；测试必须围绕真实边界。
13. **不破坏用户数据/不重置库**：禁止 `git reset --hard`、`git checkout --`、`rm` 用户数据、`DROP`/`DELETE` 未确认数据，除非用户明确要求。
14. **禁止业务层 native 时间选择器和 Design System 深导入**：`features`、`business-components`、`app`、`lib`、`api` 的生产代码只能从 `@ds` 调用公开接口；不得使用 `input[type=date|month|week|time|datetime-local]` 或通过通用 `Input` 透传这些类型。统一使用 `DatePicker`，缺少能力时先在 Design System 内扩展并补公共接口测试。

## 5. 已知边界 / 技术债

- 利润看板已不依赖不存在的 `profit_dashboard` 快照；当前由真实店铺报价、费用台账、成本版本和业绩归因在读取时派生。但这仍是试算模型，正式财务口径、历史版本冻结和业务验收未完成。
- `frontend/src/lib/month-close/` 锁状态模块已随锁月操作移除；月结页面只读取历史月结记录与预检，不再依据月结状态阻断写入，后端也不再返回 `SETTLEMENT_MONTH_LOCKED`。
- `backend/src/app.ts` 与 `backend/src/db/repositories/postgresRepositories.ts` 仍是大型组合热点。后续应按稳定 Workflow/Repository 接口渐进拆分，不得把 Express 或 SQL 细节横向扩散。
- 通用平台连接中心仍为 reserved，支持能力目录、非密钥草稿和加密凭据，但尚无通用平台同步 Adapter。飞书考核、供应链和商务销售审批已有专用 Adapter；仍须逐项核验应用权限与来源配置，不能从“已配置”推断实际读写成功。
- `ENABLE_FUTURE_WRITE_APIS=false` 关闭 `app.ts` 中显式受 `requireFutureWriteApi` 保护的写接口。已发布的出库、对账与销售审批等工作流各有权限和数据校验边界，不可把此开关理解为所有业务写入总开关；逐端点以代码与测试为准。
- 登录失败限流与登出吊销为**有界内存 + TTL**结构：失败/在途按账号与来源 IP 双维度限流，吊销按 token 过期时间清理；重启仍会清空且不跨实例共享，正式使用下建议升级为持久化（见第 6 节）。反向代理后默认不信任转发头，来源 IP 限流会看到代理地址；受信代理方案需结合部署拓扑单独配置。
- M9（下一版本决策）：库存估值/报价利润中的“当前成本”当前取最新版本行，不筛 `effective_from` / `effective_to` / `status`；未来生效的成本版本会立即影响估值。是否支持未来生效语义待下一版本决策，勿当作 bug 顺手改。
- M10（下一版本决策）：销售导入/手工订单允许 `settlementMonth` 与 `orderDate` 属不同月份，最终结算月用于业务归属，不再用于拦截写入；账期归属规则（订单日期是否强制决定结算月、允许的跨月偏移）待该功能实际开发时决策。

## 6. 正式使用须知（产品/货品中心已上线，强制）

产品中心、货品中心及其底层兼容产品/销售单元记录承载真实数据，必须按正式系统运维：

- **备份是硬性要求**：用 `scripts/backup-postgres.sh` 生成并校验 custom-format 档案；定期用 `scripts/restore-postgres.sh` 在隔离环境演练恢复。配置定时任务、异地留存与保留策略。
- **历史数据修复不随启动执行**：`maintenance:repair-legacy-data` 默认只读预演；应用仅支持明确标识的本地/预发目标，并要求 `--apply`、精确确认和经 `pg_restore --list` 校验的 `pg_dump -Fc` 备份。生产部署没有启动开关。
- **数据库完整性约束**：兼容存储中的 `products.product_code`、`sales_units.sales_unit_code`、`sales_unit_warehouse_codes.shipping_code` 与 `(product_catalog_options.kind, code)` 仍由迁移中的完整性检查守护。产品编码和货品编号必须各自唯一；若发现这些兼容字段中的历史冲突，只能报告并人工确认，不得在默认迁移中覆盖历史值。
- **本阶段不做破坏性合并**：不得因货品模型统一而删除旧表、重写历史外键、重算历史金额，或把旧货品编号映射批量改成新的事实来源。任何后续显式回填都必须先备份、先只读核数、默认关闭并可审计。
- **限流/吊销持久化**：当前已是有界内存 + TTL、账号与来源 IP 双维度；正式使用仍建议把登出吊销改为持久化并处理受信代理头，避免重启失效与单账号锁定。
- **生产密钥**：`AUTH_SECRET` 必须强随机 ≥32 位；删除/重置所有种子默认口令（`Demo123!` 等）。

## 7. 财务写能力正式开放前必做（开放前逐项确认）

财务相关读取和试算已有实现，但写能力默认关闭。将 `ENABLE_FUTURE_WRITE_APIS` 改为 true 前必须：

1. 由业务负责人确认利润、成本、费用、退款、佣金和账期归属口径，验证读取时派生模型与历史冻结策略。
2. 在隔离数据上完成平台订单/仓库出库 → 销售落账 → 退款/校正 → 对账 → 月结的端到端 UAT，证明幂等、并发和失败回滚。
3. 对所有按月写入复核权限、数值校验、事务与审计边界，并验证跨月、历史月份和调整链路；历史月结状态只作为只读事实，不得重新引入写入拦截。
4. 复核全部金额、数量、日期、枚举校验，以及写入响应、导出、审计读取的敏感字段脱敏。
5. 完成 PostgreSQL 备份与隔离恢复演练、权限矩阵审计、能力开关回滚方案和上线后监控，再由明确发布决策开启。
