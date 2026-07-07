# Cogentia 全量巡检报告 - 2026-07-07

## Baseline

- 仓库：`/Users/junyu/DevProjects/Cogentia`
- 分支状态：`main...origin/main`
- 强制文档已读：`AGENTS.md`、`CLAUDE.md`、`README.md`、`UI_SYSTEM_CONTRACT.md`、`docs/api/README.md`
- 数据库位置：`backend/data/staging.sqlite`
- 在线备份：`backend/backups/staging-20260707-072954.sqlite`
- 兼容层重点位置：`backend/src/db/repositories/sqliteRepositories.ts`
- 未执行物理数据清理；所有数据库清理项保持 dry-run/待确认。

## 可重复反馈环

- 前端截图巡检：`scripts/audit-frontend-screenshots.mjs`
- 后端/API smoke：`scripts/audit-api-smoke.mjs`
- 数据库 dry-run 审计：`scripts/audit-db-dry-run.mjs`

## 证据路径

- 修复前截图巡检：`output/audit/frontend-2026-07-06T23-38-54-282Z/frontend-screenshot-report.md`
- 修复后截图巡检：`output/audit/frontend-2026-07-06T23-55-24-247Z/frontend-screenshot-report.md`
- 修复后截图目录：`output/audit/frontend-2026-07-06T23-55-24-247Z/screenshots/`
- API smoke 报告：`output/audit/api-2026-07-06T23-55-18-961Z/api-smoke-report.md`
- DB dry-run 报告：`output/audit/db-2026-07-06T23-54-32-761Z/db-dry-run-report.md`
- staging compose redacted 配置：`output/audit/docker-compose-staging-config.redacted.yml`

## 问题清单

### High - 已修复：无效用户角色会静默回退

- 位置：`backend/src/db/repositories/sqliteRepositories.ts`
- 现象：创建/编辑用户传入不存在的 `role`/`roleId` 时，后端会落到默认或首个角色，造成权限误配。
- 原因：`userPayload` 对角色解析失败使用 fallback。
- 修复：新增 `roleForUserInput`，无效角色返回 `INVALID_USER_ROLE`/400；补充用户创建与编辑的无效角色回归测试。
- 验证：`backend/tests/auth.test.ts`，全量 backend test 通过。

### High - 已修复：仓库编码未匹配映射 re-preview 被误判

- 位置：`backend/src/db/repositories/sqliteRepositories.ts`
- 现象：已确认的未匹配仓库编码映射再次 preview 时，丢失 `unmatchedSalesUnit`，可能被误判为 update。
- 原因：从存储行恢复 mapping 时未读取 `data_json.unmatchedSalesUnit`。
- 修复：`warehouseCodeMappingFromRow` 恢复该标记；补最小回归测试。
- 验证：`backend/tests/sales-unit-warehouse-codes.test.ts`，全量 backend test 通过。

### High - 待确认：多个商品存在重复 active 成本版本

- 位置：SQLite 备份 dry-run。
- 现象：11 组商品/date active 成本版本重复。
- 原因：历史数据允许多条 `已生效` 版本并存。
- 处理：只生成候选清单，未执行清理。
- 验证：`output/audit/db-2026-07-06T23-54-32-761Z/db-dry-run-report.md`，候选行默认脱敏。

### High - 待确认：多个商品存在重复 active 价格版本

- 位置：SQLite 备份 dry-run。
- 现象：2 组商品/date active 价格版本重复。
- 原因：历史数据允许多条 `已生效` 版本并存。
- 处理：只生成候选清单，未执行清理。
- 验证：`output/audit/db-2026-07-06T23-54-32-761Z/db-dry-run-report.md`，候选行默认脱敏。

### Medium - 已修复：重复登录账号/角色 ID 返回 500

- 位置：`backend/src/db/repositories/sqliteRepositories.ts`、`backend/src/middleware/errorHandler.ts`
- 现象：重复用户登录账号或角色 ID 会落到 SQLite constraint/500。
- 原因：后端缺少显式预检查和稳定 domain error。
- 修复：新增 `DUPLICATE_LOGIN_ACCOUNT`/409、`DUPLICATE_ROLE_ID`/409。
- 验证：`backend/tests/auth.test.ts`，全量 backend test 通过。

### Medium - 已修复：用户/角色管理写入未与审计日志同事务

- 位置：`backend/src/db/repositories/sqliteRepositories.ts`
- 现象：审计日志写入失败时，用户/角色主写入可能已落库。
- 原因：写入与 `audit` 不在同一个事务边界。
- 修复：用户/角色 create/update/delete 全部包进 `withTransaction`。
- 验证：用测试 trigger 强制审计失败，确认主写入回滚。

### Medium - 已修复：旧 optional sales unit 的 `productId` 字段读取不一致

- 位置：`backend/src/db/repositories/sqliteRepositories.ts`
- 现象：`sales_units_optional.product_id` 为空但 `data_json.productId` 有值时，全量读取与商品 scoped 读取不一致；若两者冲突，又可能误归属。
- 原因：兼容查询没有明确 SQL 列与 JSON fallback 的优先级。
- 修复：SQL `product_id` 非空时作为权威来源；只有 SQL 列为空时才用 `data_json.productId` fallback，并在读取 JSON 时回填权威 `productId`。
- 验证：`backend/tests/write-workflows.test.ts` 覆盖 JSON-only 与冲突行。

### Medium - 待确认：有成本覆盖但无价格覆盖的商品

- 位置：SQLite 备份 dry-run。
- 现象：14 个商品有成本版本但没有价格版本。
- 原因：可能是真实业务阶段，也可能导致报价准备度不完整。
- 处理：只列候选，不清理。
- 验证：`output/audit/db-2026-07-06T23-54-32-761Z/db-dry-run-report.md`。

### Low - 已修复：初始截图巡检的月结 404 控制台噪声

- 位置：`scripts/audit-frontend-screenshots.mjs`
- 现象：初始巡检有 4 条 `/api/month-close/2026-06` 404 console error。
- 原因：截图 fixture 没有准备该月月结记录。
- 修复：截图巡检运行时插入未锁账的 synthetic month-close batch。
- 验证：修复后两次截图巡检均为 38 张截图、0 console error、0 failed request。

### Low - 待确认：移动端/宽表可视区外元素

- 位置：产品、商品、库存、利润、系统用户/角色等宽表或横向 tab 区域。
- 现象：Playwright 诊断记录部分表头、筛选按钮或 tab 在 viewport 外。
- 原因：这些页面依赖横向滚动或宽表布局。
- 处理：未作为阻断 bug 修改；保留为视觉候选，后续可按移动端表格策略专项收敛。
- 验证：页面级 horizontal overflow 为 0，控制台错误和网络失败均为 0。

### Low - 待确认：未引用启用状态目录项

- 位置：SQLite 备份 dry-run。
- 现象：6 个启用目录项未被当前商品引用。
- 原因：可能是预置 master data，也可能是过期选项。
- 处理：只列候选，不清理。
- 验证：`output/audit/db-2026-07-06T23-54-32-761Z/db-dry-run-report.md`。

## 数据库处理结果

- 已备份：`backend/backups/staging-20260707-072954.sqlite`
- 审计模式：read-only dry-run + `PRAGMA query_only=ON`
- 实际执行：无物理删除、无归档、无数据修正。
- dry-run 正候选：重复 active 成本版本 11 组、重复 active 价格版本 2 组、有成本无价格 14 条、未引用启用目录项 6 条。
- 报告策略：候选行默认脱敏；如确需原始候选行，必须显式使用 `--include-raw-candidates` 或 `DB_AUDIT_INCLUDE_RAW=true`，并在受控环境查看。
- 回滚方案：如后续确认执行数据修正，先停止服务，再用 `scripts/restore-sqlite.sh` 从上述备份恢复，或仅反向执行已确认事务。

## 验证命令

```bash
cd backend && npm test -- auth.test.ts write-workflows.test.ts sales-unit-warehouse-codes.test.ts
cd backend && npm run typecheck && npm test && npm run build && npm run lint && npm audit
cd frontend && npm run typecheck && npm test && npm run build && npm run lint && npm audit
node --disable-warning=ExperimentalWarning scripts/audit-api-smoke.mjs
PLAYWRIGHT_NODE_PATH=/tmp/cogentia-playwright/node_modules node --disable-warning=ExperimentalWarning scripts/audit-frontend-screenshots.mjs
node --disable-warning=ExperimentalWarning scripts/audit-db-dry-run.mjs --db backend/backups/staging-20260707-072954.sqlite
AUTH_SECRET=<generated-strong-secret> docker compose -f docker-compose.staging.yml config
```

## 剩余风险

- 数据库重复 active 成本/价格版本需要业务确认哪个版本保留或归档；本次没有执行清理。
- 成本有覆盖但价格无覆盖的商品需要确认是否处于正常建档阶段。
- 未引用启用目录项可能是保留选项，不能自动删除。
- 移动端宽表/横向 tab 的可视区外诊断仍存在；当前没有 console/network/layout 阻断。
- 旧报价覆盖状态的前端 normalizer 需要单独 fixture 验证，未在本轮改动中修复。
- 多个未来/占位页面本轮仅作为导航可达性检查，没有把产品范围外的占位内容改成真实功能。
