# 数据输入、编辑、保存、读取与测试防误写审计

审计日期：2026-06-21

## 目标

排查全库中会输入、编辑、保存、读取业务数据的路径，明确哪些代码会写库，哪些代码只读，哪些测试或脚本可能触达真实用户库；补上防线，避免测试、试跑或开发改动把用户数据覆盖、改成 0、改成空值，或误删。

## 数据库边界

| 场景 | 当前路径 | 结论 |
| --- | --- | --- |
| 开发/本机真实库 | `backend/data/staging.sqlite`，由 `backend/src/config.ts` 默认解析 | 仅服务启动、显式 `db:migrate`、显式 `db:seed`、手动脚本会使用 |
| Docker/staging 库 | `.env` / `DB_PATH`，默认 `/data/staging.sqlite` | 由 `docker-compose.staging.yml` 注入 |
| 后端测试库 | 所有后端测试使用 `mkdtemp(tmpdir())/staging.sqlite` | 已加硬拦截：Vitest/test 环境拒绝打开非临时 SQLite |
| 前端测试网络 | 默认 API 指向 `127.0.0.1:8787/api` | 已加硬拦截：未 mock 的测试 fetch 到 live backend 会失败 |
| SQLite 备份 | `scripts/backup-sqlite.sh` | 已改用 `sqlite3 .backup`，避免 WAL 模式下只复制主文件漏数据 |

## 输入、编辑、保存、读取清单

| 模块 | 输入/编辑 | 保存接口 | 读取接口 | 防覆盖措施 |
| --- | --- | --- | --- | --- |
| 产品基础资料 | `frontend/src/features/product/ProductDetailPage.tsx` 产品抽屉、批量维护 | `POST /api/products`、`PATCH /api/products/:productId` | `GET /api/products`、`GET /api/products/:productId` | 表单 dirty 状态保护，刷新详情时不重置未保存编辑；dirty 时注册浏览器离开保护 |
| 测算成本 | 产品维护抽屉、测算成本工作台、批量导入 | `POST /api/products/:productId/cost-versions` | `GET /api/products/:productId/cost-versions`、产品详情 | 空字符串不按 0 保存；后端至少要求一个有效成本数字；新版本合并上一版快照，仅写明确提交字段；工作台编辑有改动时注册浏览器离开保护 |
| 价格体系 | 产品维护抽屉、价格体系工作台 | `POST /api/products/:productId/price-versions` | `GET /api/products/:productId/price-versions`、产品详情 | 空字符串不按 0 保存；后端至少要求一个有效价格数字；新版本合并上一版快照；工作台编辑有改动时注册浏览器离开保护 |
| 商品/SKU | 商品维护抽屉、SKU 编辑抽屉 | `POST /api/sales-units`、`PATCH /api/sales-units/:salesUnitId`、`DELETE /api/sales-units/:salesUnitId` | `GET /api/sales-units`、产品详情 | 保存走显式接口，不再是前端占位；删除是明确按钮动作 |
| 产品目录 | 品牌、品类、编码片段、规格、生命周期配置 | `POST/PATCH/DELETE /api/product-catalog/:kind` | `GET /api/product-catalog/options` | 目录保存同步产品编码属业务规则；删除需显式动作 |
| 店铺配置 | 店铺抽屉 | `PATCH /api/platform-shops/:shopId` | `GET /api/platform-shops` | `skuMappings` 空值/非法值后端拒绝，不再落成 0 |
| 渠道报价 | 报价表单 | `POST /api/channel-quotes` | `GET /api/channel-quotes`、`GET /api/channel-quotes/history` | `quotePrice`、`floorPrice` 空值/非法值前后端拒绝 |
| 利润费用 | 费用表单 | `POST /api/profit-dashboard/expense-ledger` | `GET /api/profit-dashboard/*` | `amount` 空值/非法值前后端拒绝 |
| 销售导入与月结试算 | 导入 wizard、月结、归因、佣金 | `POST /api/sales-import/*`、`POST /api/month-close/*`、`POST /api/commission/*` | `GET /api/month-close/:settlementMonth` | 后端测试使用临时库；真实试跑必须用备份和 sentinel 清理 |
| 用户/角色/权限 | 系统配置页面 | `POST/PATCH/DELETE /api/users`、`POST/PATCH/DELETE /api/roles` | `GET /api/users`、`GET /api/roles`、`GET /api/permissions` | 写入需要系统权限；测试期不能碰真实库 |
| 审计日志 | 后端 repository/workflow 写入 | 自动 `INSERT audit_logs` | `GET /api/audit-logs` | 写操作保留审计；测试 sentinel 清理时必须同步清理审计 |

## 测试与开发防误写规则

1. 后端单元/集成测试必须传入临时 `dbPath`，禁止使用默认真实库。
2. `backend/src/db/connection.ts` 已在 Vitest/test 环境强制校验：只允许 `tmpdir()` 下的 SQLite 或 `:memory:`。
3. 前端测试必须 mock `fetch`；未 mock 的 `http://127.0.0.1:8787/api/*` 请求会被 `frontend/src/test/setup.ts` 阻断。
4. 真实 staging 试跑必须先备份，使用唯一 sentinel 标记写入，试跑完成后删除 sentinel 业务行和对应审计行，再比对前后计数。
5. 不能用 mock/fixture 数据回填真实业务字段；测试 fixtures 只能进临时库或 mocked fetch。
6. 成本、价格、报价、费用、店铺 SKU 映射等数字字段，空值代表未填写，不允许自动转成 0。
7. 任何页面、抽屉或工作台只要存在 dirty/draft 编辑态，必须使用 `frontend/src/lib/navigation/useUnsavedChangesWarning.ts` 注册 `beforeunload` 保护，避免刷新、关闭标签页或真实链接跳转丢失未保存数据。
8. 新增同类编辑态时，前端测试必须派发 `beforeunload` 事件覆盖 dirty 时被阻止、保存或取消后解除保护。

## 已补的长期保护

| 文件 | 保护 |
| --- | --- |
| `backend/src/db/connection.ts` | 测试环境拒绝打开非临时 SQLite，防止测试误碰 `backend/data/staging.sqlite` |
| `backend/tests/db.test.ts` | 回归测试覆盖“测试环境禁止打开真实 staging 库” |
| `frontend/src/test/setup.ts` | 测试环境默认阻断未 mock 的 live backend fetch |
| `frontend/src/__tests__/runtime-data-source-policy.test.ts` | 回归测试覆盖“未 mock live backend fetch 会失败” |
| `frontend/src/lib/navigation/useUnsavedChangesWarning.ts` | dirty/draft 编辑态统一注册浏览器离开保护 |
| `frontend/src/__tests__/app-routing.test.tsx` | 回归测试覆盖产品维护抽屉、测算成本工作台、价格体系工作台的未保存改动离开保护 |
| `scripts/backup-sqlite.sh` | 使用 SQLite `.backup` 安全备份 WAL 模式数据库 |

## 剩余需要人工确认的真实库操作

以下命令是显式运维操作，会改真实库，不属于自动测试路径：

| 命令/入口 | 行为 | 建议 |
| --- | --- | --- |
| `npm run db:migrate` | 对 `DB_PATH` 指向的库执行 schema 和历史数据规范化迁移 | 运行前执行 `bash scripts/backup-sqlite.sh` |
| `npm run db:seed` | 对空库或缺少基础账号/店铺配置的库补基础数据 | 运行前备份；禁止作为测试初始化真实库 |
| `npm run dev` | 打开真实开发库，执行迁移和非破坏性 seed | 本地开发前确认 `DB_PATH` 指向正确 |
| 手动 SQL / 一次性 Node 脚本 | 可直接修改真实库 | 必须先备份、用 sentinel、跑完清理并比对计数 |
