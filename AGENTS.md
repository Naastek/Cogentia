# AGENTS.md — 工程契约（强制）

适用于本仓库（凝识零售业务操作系统）的所有自动化代理与贡献者。详细背景见 [CLAUDE.md](CLAUDE.md)；本文件是不可违反的硬约束清单。

## 数据安全
- 迁移（`backend/src/db/migrate.ts`）默认路径只许新增表/列/索引，**不得 DROP/DELETE/重写用户数据**；一次性修复必须显式开关 + 默认关闭 + 先备份。
- 种子（`backend/src/db/seed.ts`）只许补齐缺失基础数据（`ON CONFLICT DO NOTHING` 或空表判定），**不得覆盖/污染已有业务数据**。
- 产品、商品 SKU、财务、成本、价格、利润、提成、导入和月结相关业务数据默认只允许归档；已归档且后端确认无引用/草稿态的数据，才允许二次确认后物理删除。
- 备份不是删除池；不得把仍有业务引用的数据从主库物理删除后只留在 PostgreSQL 备份中。
- 禁止 `git reset --hard`、`git checkout -- <file>`、删除或重置用户数据库，除非用户明确要求。

## 后端边界（不可只做前端）
- 财务/成本/报价/利润/提成/费用/月结写入：金额、数量、比例必须后端校验（有效数字、非负、范围），多表写入用事务。
- 月结锁定后，对该结算月的写入必须返回 409；新增按月写接口必须接入锁检查。
- 权限在后端 `requirePermission` 强制；读写权限分离，敏感字段按 `*.field.view` 脱敏。

## 敏感信息
- 成本/价格/利润/提成/佣金/密钥不得出现在普通响应、写入响应、导出文件、审计日志读取结果中（除非具备对应查看权限）。
- 明文密码、口令哈希、令牌不得进入审计日志或任何响应。
- 前端令牌**只存内存**，禁止 `localStorage`/`sessionStorage`/cookie 持久化。

## 配置与部署
- 生产/预发必须拒绝默认、弱、占位 `AUTH_SECRET`（≥32 字符）；`config.ts` 与 `scripts/require-staging-env.sh` 占位名单保持一致。
- PostgreSQL 备份必须使用 `pg_dump -Fc`，落盘后用 `pg_restore --list` 校验；恢复前先停服并显式确认。
- 升级 Node/Docker/PostgreSQL/依赖必须同步重跑前后端 build+test 并验证容器与数据库健康检查。

## 流程
- 每次改动后必须跑：后端与前端各自的 `typecheck` + `test` + `build` + `lint`，并保持 `npm audit` 0 漏洞。
- Critical/High/Medium 修复必须附最小回归测试。
- 禁止为通过测试而弱化安全/校验/脱敏边界。
- 危险/对外/不可逆操作，先确认再执行。

## 校验命令
```bash
# backend
cd backend && npm run typecheck && npm test && npm run build && npm run lint && npm audit
# frontend
cd frontend && npm run typecheck && npm test && npm run build && npm run lint && npm audit
# 编排
docker compose -f docker-compose.staging.yml config
```
