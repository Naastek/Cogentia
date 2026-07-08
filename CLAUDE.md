# CLAUDE.md — 凝识零售业务操作系统 工程约束与指南

本文件是给在本仓库工作的 AI 代理与工程师的长期约束文档。**修改代码前必读，违反“硬约束”的改动一律不得合并。**

## 1. 项目概览

- 公司内部**正式使用**的简体中文业务系统（公司名“凝识”/Cogentia），1.0 进行中。
- 前端：Vite + React 19 + TypeScript（`frontend/`）。Token 仅存内存，路由与 RBAC 仅作展示门控，**真正的权限在后端**。
- 后端：Express 4 + Node 内置 `node:sqlite`（`DatabaseSync`，同步 API）+ TypeScript（`backend/`）。
- 持久化：SQLite（WAL 模式）。承载**真实生产数据**，必须按正式系统做备份与数据保护（见第 6 节）。
- 部署：单机 Docker Compose（`docker-compose.staging.yml`，文件名沿用 staging 仅为部署环境命名），前端 Nginx 提供静态文件并反代 `/api`。

**模块开放状态：**
- **产品中心（已正式使用，真实数据）**：产品、产品目录字典、成本/价格版本、销售单元、产品关联。
- **财务/经营模块（开发中，暂未正式开放）**：利润看板、月结结算、销售导入入账、业绩归因、提成。后端校验/锁账/脱敏边界已就位，但端到端业务未跑通，正式开放前须完成第 7 节清单。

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

整库一键：`bash scripts/check-all.sh`。

部署相关：`docker compose -f docker-compose.staging.yml config`（校验编排）；改动 Dockerfile/依赖/Node 版本时必须重新 `staging-build.sh` 验证镜像可构建、容器可启动。

## 3. 架构关键事实（改前先了解）

- 路由与权限：`backend/src/app.ts`。每个业务路由都过 `requirePermission('<perm>')`（`backend/src/middleware/rbac.ts`），其中还会拦截 `passwordResetRequired` 用户。
- 鉴权：自定义 HMAC-SHA256 令牌（`backend/src/auth/token.ts`），claims 含 `tokenVersion`（改密码后递增使旧 token 失效）与 `jti`（登出吊销，内存集合）。口令用 scrypt（`backend/src/auth/password.ts`）。
- 数据层：`backend/src/db/repositories/sqliteRepositories.ts`（全部参数化 SQL，业务数据存 `data_json`）。
- 事务：`node:sqlite` 是同步的，单请求处理期间不会与其它请求交错；多语句写操作用 `BEGIN/COMMIT/ROLLBACK` 包裹。
- 月结锁：`backend/src/workflows/trialWorkflows.ts` 的 `isSettlementMonthLocked` / `assertSettlementMonthOpen`，以及 `app.ts` 的 `rejectLockedSettlementMonth`。
- 敏感字段脱敏：`app.ts` 中 `sanitizeQuoteRows` / `sanitizeProfitRecord` / `sanitizeProductDetail` / `sanitizeAuditPayload`，按查看者权限在响应（含写入响应、审计日志读取）层做。
- 页面-权限抑制：`backend/src/auth/pagePermissionMap.ts` 是权威映射；每请求按角色 `visiblePages` 计算生效权限，`role.manage` 永不抑制，未映射权限不会被页面可见性收回。新增页面或权限时必须同步更新该映射。
- 迁移与种子：`backend/src/db/migrate.ts`（仅 `CREATE TABLE IF NOT EXISTS` + 索引），`backend/src/db/seed.ts`（按 `app_metadata` 标志与空表判断，幂等、不覆盖已有数据）。

## 4. 硬约束（不可违反）

1. **迁移不得破坏数据**：`migrate.ts` 只能新增表/列/索引；默认路径下不得 `DROP`、`DELETE`、`UPDATE` 或重写用户数据。任何一次性修复脚本必须显式开关（如 `ENABLE_LEGACY_DATA_REPAIR`）且默认关闭，并在执行前要求备份。
2. **种子只补缺失基础数据**：`seed.ts` 只能用 `INSERT OR IGNORE` 或在“表为空/全新库”判定下补齐角色、权限、字典等基础数据，**不得覆盖或污染已有业务数据**；新增种子逻辑必须保留 `staging_seed_initialized` / 计数判定。
3. **财务写入必须后端校验 + 事务**：财务、成本、报价、利润、提成、费用、月结相关写入，金额/数量/比例必须在后端校验（有效数字、非负、范围），且多表写入用事务包裹。前端校验只是体验，不构成边界。
4. **锁账期不可写**：月结锁定后，对该 `settlementMonth` 的报价、费用、校正、业绩归因、提成快照等写入必须返回 409（`SETTLEMENT_MONTH_LOCKED`）。新增任何按月归属的写接口，必须接入锁检查。
5. **敏感字段不外泄**：成本、价格、利润、提成、佣金、密钥等敏感字段不得出现在普通 API 响应、写入响应、导出文件、审计日志读取结果中——除非查看者具备对应 `*.field.view` / 管理权限。新增敏感字段时，必须同步更新 `app.ts` 的脱敏键集合。**明文密码、口令哈希、令牌一律不得写入审计日志或任何响应。**
6. **Token 不得持久化**：前端只允许将令牌保存在内存（见 `frontend/src/api/client.ts` 的 `memoryAuthToken`）。**禁止** `localStorage` / `sessionStorage` / cookie 持久化令牌（已有回归测试守护）。
7. **生产/预发拒绝弱密钥**：`AUTH_SECRET` 在 production 下必须非占位、≥32 字符（`backend/src/config.ts` 的 `resolveAuthSecret`，以及 `scripts/require-staging-env.sh` 预检；两处占位名单需保持一致）。不得在生产放行默认/占位密钥。
8. **SQLite 在线备份**：备份必须走 `sqlite3 .backup`（见 `scripts/backup-sqlite.sh` 与 README），WAL 模式下**不得只复制主 `.sqlite` 文件**，否则会丢失未 checkpoint 的写入。恢复前先停服。
9. **校验全绿**：每次改动后必须跑第 2 节的 typecheck/test/build/lint（前后端各一遍），并保持 `npm audit` 0 漏洞。
10. **Critical/High/Medium 修复必须带回归测试**：安全/数据一致性类修复，必须新增能复现问题、并在修复后转绿的最小测试。
11. **依赖与运行时升级需同步验证**：升级 Node（Dockerfile `node:24-slim`）、Docker 基镜像或依赖时，必须同时重跑前后端构建/测试并验证容器启动；`node:sqlite` 需要 Node 22.5+/24，降级会导致运行时崩溃。
12. **不弱化边界换测试通过**：禁止为了让测试过而放宽校验、脱敏或权限；测试必须围绕真实边界。
13. **不破坏用户数据/不重置库**：禁止 `git reset --hard`、`git checkout --`、`rm` 用户数据、`DROP`/`DELETE` 未确认数据，除非用户明确要求。

## 5. 已知边界 / 技术债（勿当作 bug 误删；属“财务模块未开放”范畴，不影响产品中心）

- 利润看板的 summary / 渠道贡献 / 达人 / 销售单元接口读取 `month_close_snapshots` 中 `snapshot_type='profit_dashboard'` 的快照，但当前**没有任何代码写入该快照**，因此这些聚合为空；费用台账（`profit_expense_ledger`）是真实写入。补齐利润聚合属财务模块开发，须在该模块正式开放前完成。
- `frontend/src/lib/month-close/useMonthCloseLock.ts` 与 `MonthClosePage` 的“锁账状态”为前端静态桩，不反映后端真实锁状态；后端锁是权威的（写入仍会被 409 拦截）。修复属财务模块开发。
- 登录失败限流与登出吊销集合为内存态、按账号键，重启即失效；正式使用下建议升级为持久化 + IP 维度（见第 6 节）。
- M9（下一版本决策）：库存估值/报价利润中的“当前成本”当前取最新版本行，不筛 `effective_from` / `effective_to` / `status`；未来生效的成本版本会立即影响估值。是否支持未来生效语义待下一版本决策，勿当作 bug 顺手改。
- M10（下一版本决策）：销售导入/手工订单允许 `settlementMonth` 与 `orderDate` 属不同月份，锁账检查只看最终结算月；账期归属规则（订单日期是否强制决定结算月、允许的跨月偏移）待该功能实际开发时决策。

## 6. 正式使用须知（产品中心已上线，强制）

产品中心承载真实数据，必须按正式系统运维：

- **备份是硬性要求**：用 `scripts/backup-sqlite.sh`（已带 `PRAGMA integrity_check` 校验）按计划备份；用 `scripts/restore-sqlite.sh` 演练恢复。WAL 模式严禁只复制主 `.sqlite` 文件。建议配置定时任务 + 异地留存 + 保留策略。
- **`ENABLE_LEGACY_DATA_REPAIR` 严禁对真实数据开启**：它会盲替换 `data_json`、删除用户/角色、重建产品编码，可能损坏真实产品数据。仅限一次性迁移、且执行前必须完整备份。生产环境不得设置该变量。
- **数据库完整性约束**：`products.product_code` 与 `(product_catalog_options.kind, code)` 的唯一性由迁移中的 `applyIntegrityConstraints` 守护（仅在数据无重复时建立唯一索引，发现重复只告警不阻断启动）。新增主数据维度时应同步加唯一约束。
- **限流/吊销持久化**：正式使用建议把登录失败限流与令牌吊销改为持久化 + IP 维度，避免重启失效与单账号锁定。
- **生产密钥**：`AUTH_SECRET` 必须强随机 ≥32 位；删除/重置所有种子默认口令（`Demo123!` 等）。

## 7. 财务模块正式开放前必做（开放前逐项确认）

财务/经营模块未跑通前不得对外开放；正式开放前必须：

1. 实现利润聚合（看板从真实费用/导入/归因/成本价格派生，而非空快照），并保证脱敏与事务。
2. 前端月结锁改为读 `/api/month-close/:month` 真实状态，消除静态桩误导。
3. 打通销售导入 → 落账 → 对账闭环；确认导入确认不会部分成功/重复入账/错误入账。
4. 端到端验证锁账后任何按月写入均被拒（已有后端 409，需补业务级回归）。
5. 对全部财务写入补齐金额/数量/日期/枚举的后端校验与并发/重放防护回归测试。
