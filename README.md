# 凝识零售业务操作系统

“凝识”为公司名。凝识零售业务操作系统是公司内部正式使用的 Simplified Chinese 业务系统。前端为 Vite/React，后端为 Express + PostgreSQL，含真实登录/RBAC、持久化与审计。

模块声明状态（1.0 进行中，权威状态见 `frontend/src/app/routes.ts`；`released` 不代表本次已核实生产部署）：

- **已发布**：工作台、产品、货品、销售运营读取与工作流、内容管理工作台、库存履约与供应链、考核文档、商务销售审批、AI 数据分析与外部接口、飞书集成、账户/用户/角色/操作日志。内容管理的数据源页面会如实区分已接入、未配置和不可用状态。
- **预览/保留**：销售数据导入、导入模板、月结及平台连接等。部分后端读取和试算已经可用，但正式数据接入或未来阶段写接口仍未开放，不能按“页面存在”判断正式开放。

按模块的实现依据与未验证项见 [功能状态与证据](docs/function-status.md)。

当前模块分层、依赖方向和运行边界见 [docs/architecture.md](docs/architecture.md)；强制安全规则见 [AGENTS.md](AGENTS.md)。

设计系统的现状核查、目标职责、官方参考转译与 M0–M5 迁移方案见 [Cogentia Design System 目标架构与迁移契约](docs/design/11-design-system-target-architecture-and-migration-contract.md)（M0 已修订；[M1 目录与基线记录](docs/design/m1-20261022/README.md)，实现另行确认）。

## 产品与货品领域

- **产品**是产品中心维护的实际产品，成本、价格、单位和库存绑定均关联到产品。
- **货品**是产品在仓库履约时对应的出库身份，正式标识为货品编号；系统不维护店铺专属 SKU。
- 货品通过“组成产品 × 数量”表达组合关系，由货品中心的维护负责人维护。
- `/api/products` 与 `/api/goods` 分别维护产品和货品，底层继续使用 `products`、
  `sales_units` 和 `sales_units_optional`。
- 出库导入遇到未知编号时，使用仓库提供的同一个货品编号自动建立并高亮待校正货品，
  等待货品中心的维护负责人补齐组成产品等资料。
- 本阶段不执行破坏性数据库合并，不删除旧表，不覆盖或重算历史订单、库存、报价、成本及
  导入记录。

## 本地开发

默认复用 Mac 对应项目的主工作区；环境选择、额外工作区条件与交接规则见 [AGENTS.md](AGENTS.md)。先核查可复用服务及端口归属。仅在本工作树尚无 `.env` 时复制配置：

出库来源的新格式写入默认关闭；普通启动沿用旧格式，兼容读器保留。不要为了启动或验收一般功能开启该开关，专门的验证及启用条件见[出库来源存储](docs/outbound-source-storage.md)。

```bash
test -e .env || cp .env.example .env
# 编辑 .env：COMPOSE_PROJECT_NAME=cogentia-local、POSTGRES_DB=cogentia-local
# 替换 POSTGRES_PASSWORD 和 AUTH_SECRET，并核对空闲的 POSTGRES_PORT / STAGING_HTTP_PORT
```

路径 A：用 Compose 启动隔离的完整环境。以上数据库名适用于新建本地卷；已有卷必须复用其真实库名，修改 env 不会重命名库，也不得因此重置数据卷。

```bash
bash scripts/staging-up.sh
```

路径 B：需要宿主机前后端热更新时，不先执行路径 A；如果完整 Compose 环境已在运行，
先核验环境隔离、代码和配置；保留其他任务的服务，复用已确认的本地 PostgreSQL，并为本任务前后端选择空闲端口。后端显式提供隔离数据库的 `PG*` 参数和开发用
`AUTH_SECRET`：

```bash
# 仅当缺少可复用的本地 PostgreSQL 时启动；不得停止其他任务服务
COGENTIA_DEPLOY_ENV=.env scripts/compose.sh --env-file .env \
  -f docker-compose.staging.yml up -d postgres

cd backend
npm ci
PGHOST=127.0.0.1 \
PGPORT='<与 .env 的 POSTGRES_PORT 相同>' \
PGUSER=cogentia \
PGPASSWORD='<与 .env 的 POSTGRES_PASSWORD 相同>' \
PGDATABASE=cogentia-local \
AUTH_SECRET='<本地开发密钥，至少 32 字符>' \
npm run dev
```

```bash
cd frontend
npm ci
VITE_API_BASE_URL=http://127.0.0.1:8787/api npm run dev
```

前端默认监听 `127.0.0.1:5173`，后端默认监听 `127.0.0.1:8787`。端口或
API 地址被占用时，以 package script 和当前环境变量为准，不要假设 Compose 的
`STAGING_HTTP_PORT` 等于 Vite 开发端口。

本地健康检查：后端 `http://127.0.0.1:8787/health`、Vite `http://127.0.0.1:5173/`；实际端口以本次启动值为准。交付用户验收页面前须按[本地角色预览](docs/development-standards.md#本地验收直接进入与角色切换)准备正式 API 示例会话，验证首次打开、刷新和重新打开均已登录。Compose 静态服务不加载开发角色预览，用户验收入口使用路径 B 的 Vite 开发服务器。`prepare-local-preview-accounts.ts` 当前限定 `cogentia-reconciliation-local`，对账样例须按该精确库名配置前后端与 fixture；考核、供应链使用各自文档中的本地 fixture，不能对任意数据库运行。

首次管理员账号不再由 seed 自动创建。空库需要手动初始化首个管理员，且只允许在 `users` 为空时运行：

```bash
cd backend
npm run db:bootstrap-admin -- \
  --login-account <登录账号> \
  --name <姓名> \
  --initial-password '<初始密码>' \
  --role-id system_admin
```

该命令须沿用上述后端的同一组显式 `PG*` 环境参数，不会在应用启动、Docker 启动、migration 或 seed 中自动运行。新账号首次登录后必须修改初始密码。

工作台和销售数据的 AI 分析默认使用 `gpt-6-astra`，仅在配置后端 `AI_API_KEY` 后启用。
已有环境若显式设置了 `AI_MODEL`，仍使用该值；迁移时需将其改为 `gpt-6-astra`。
宿主机后端也支持 `OPENAI_API_KEY`、`OPENAI_BASE_URL` 和 `OPENAI_MODEL` 别名，Compose 使用 `AI_*` 配置。
当前分析仅发送按权限过滤的聚合数据，使用无工具调用的 Chat Completions JSON 输出，
没有设置采样参数或覆盖推理强度。未来加入工具调用时必须切换到 Responses API。
模型访问权限需用实际 API 账号验证，配置完成本身不代表模型调用成功。
迁移兼容规则见 [OpenAI 官方模型指南](https://developers.openai.com/api/docs/guides/latest-model)。

## 数据初始化边界

`backend/src/db/seed.ts` 采用事务与 `ON CONFLICT DO NOTHING`，幂等补齐：

- 内置角色与权限目录。
- 两条基础履约仓库主数据（仅在对应 ID 缺失时插入，不覆盖已有仓库）。
- `staging_seed_initialized` 元数据标志。

除上述基础行外，以下数据均视为数据库业务数据，不允许由 seed 自动创建、补默认值或覆盖：

- 员工账号、登录账号、初始密码。
- 平台店铺、店铺映射、平台配置。
- 产品中心、货品中心、底层兼容产品/销售单元记录、产品目录字典、生命周期目录、成本/价格版本及新增仓库业务记录。
- 销售报表、业绩提成、费用、利润、导入、月结等经营数据。

启动 seed 不会覆盖既有角色授权或仓库字段；历史 `ENABLE_SEED_PERMISSION_SYNC` /
`SEED_PERMISSION_SYNC_ROLE_IDS` 配置不会触发角色权限改写。业务数据应来自数据库迁移、
后台维护或受控导入。

既有数据库启用平台连接中心时，不依赖 seed 覆盖角色。先运行 `bash scripts/grant-integration-roles.sh` 只读预演；完成并验证 `pg_dump -Fc` 备份后，再显式运行 `CONFIRM_INTEGRATION_PERMISSION_GRANT=YES VERIFIED_POSTGRES_BACKUP=/absolute/path/to/verified.dump bash scripts/grant-integration-roles.sh --apply`。包装脚本会解析部署 env、复核备份，并在后端容器内执行维护命令。它只为 `ecommerce_manager` 补齐查看/配置权限、为 `system_admin` 补齐查看/配置/凭据管理权限，并写入审计日志。

既有数据库启用内容管理也不依赖 seed 覆盖角色。先运行 `bash scripts/grant-content-roles.sh` 只读预演；完成并验证 `pg_dump -Fc` 备份后，再显式运行 `CONFIRM_CONTENT_PERMISSION_GRANT=YES VERIFIED_POSTGRES_BACKUP=/absolute/path/to/verified.dump bash scripts/grant-content-roles.sh --apply`。该操作只为 `ecommerce_manager`、`marketing_manager`、`system_admin` 补齐内容查看、维护、同步与敏感指标权限，为 `supervisor` 补齐查看与敏感指标权限，并在保留现有权限和页面限制的前提下写入审计日志。

## 列表读取与地图资源

库存及工厂库存列表按本次结果中的产品与仓库批量加载名称、最新成本及售价；
非空列表最多四次数据库读取，不跨请求缓存敏感字段。最新版本仍按生效日期、
数字版本号、原版本号降序选择；不改变未来版本/归档版本的现有口径，缺失金额仍为空。

地域地图预处理保留原全国 GeoJSON 与许可证，同时按省/市生成下级分片。
页面优先读取当前父地区的分片，没有父地区或分片返回 404 时使用全国文件；
切换地区会取消失效请求。分片不简化边界，减少单次下载和解析，但为兼容全国视图，
发布资源总量会增加。`npm run dev` / `npm run build` 自动生成这些可重建文件。

## 检查

```bash
cd frontend
npm ci
npm run e2e:install # 首次运行或 Playwright 升级后执行一次
cd ..
bash scripts/check-all.sh
```

该脚本运行架构/UI 契约、脚本回归、前后端 typecheck、test、build、lint、Playwright 金丝雀和有界 npm audit；依赖安装与耗时检查可复用有效记录，金丝雀及漏洞审计当次执行。首次需先安装前端依赖才能执行 `e2e:install`；门禁本身不下载浏览器。记录有效期及提交后 `--verify-sha` 入口见[验证记录与复用](docs/development-standards.md#验证记录与复用)。

每次实际检查在 `output/verification/<run>/` 记录 `environment-changes.json`（环境变量名的变化）、`shadow-plan.json`（只观察、不决定放行）和 `timings.json`（阶段计时）。默认完整门禁及有效记录复用规则不变；影子计划不是按改动跳过测试的开关。测试用户准备仅在当前模块内复用真实 scrypt 哈希，不共享数据库状态。具体安全和计时边界见上述规范。 发布工具另在原发布记录及 `[release-timing]` 日志给出细分耗时；这些观测不代替原健康、备份或发布检查。
后端 `npm run typecheck` 只校验、不输出文件；`npm run build` 单独生成生产产物。启动迁移仍完整执行，只合并静态 DDL 的数据库往返；测试权限准备按每个数据库独立批量补齐。测试、构建、备份、部署及线上验收须分别计时，不能把测试耗时写成完整发布耗时。

继续验证同一工作树直接使用上述默认门禁，不需先手动重复 `npm ci` 或 build；它会检查依赖、源码和产物并决定重装/重验，`npm-shrinkwrap.json` 的增删改也会使依赖记录失效。前端门禁已将 typecheck 与 bundle 分开。生产镜像不能直接套用本机 dist；现有镜像复用能力与尚未实现的跨阶段晋升见[构建一次与制品晋升](docs/component-releases.md#构建一次与制品晋升)。
架构检查用于阻止前后端互相导入、
Design System 反向依赖业务层、跨 Feature 深层导入、Repository/Workflow 泄漏
HTTP 层依赖和文件循环依赖。详细规则见 [docs/architecture.md](docs/architecture.md)。

## 数据删除与归档规则

产品、货品、底层兼容产品/销售单元、角色、财务、成本、价格、利润、提成、导入和月结相关数据均按正式业务数据处理，删除必须遵守：

- 默认删除动作是**归档**，不得直接物理删除已有业务引用的数据。
- 后端负责判断引用关系并返回 `deleteMode`、`hasReferences`、`canHardDelete`；前端只能据此展示“归档”或“彻底删除”按钮，不能自行决定是否可物理删除。
- 有成本、价格、货品组成、底层兼容产品/销售单元、账务、导入或审计引用的数据只能归档。归档后仍保留在主库中，用于历史查询、报表、审计和恢复。
- 已归档且确认无引用的草稿/孤立数据，才允许在二次确认后物理删除。
- 备份不是删除池。PostgreSQL 备份只用于灾难恢复和回滚校验，不能把仍有业务引用的数据从主库物理删除后只留在备份中。

## 运行时安全开关

- `ENABLE_FUTURE_WRITE_APIS=false`：默认关闭尚未正式开放的未来阶段写接口。财务、月结、业绩、提成等模块正式开放前，不得在预发/生产打开。
- `ENABLE_INTEGRATION_WRITES=false`：默认关闭平台连接写入。开放人工授权工作台时必须同时配置独立的 `INTEGRATION_CREDENTIALS_KEY`（32 字节 hex 或 base64url）；该密钥不得与 `AUTH_SECRET` 共用。
- 历史数据修复已从启动迁移中移出，统一使用部署 wrapper 预演。脚本只结构化更新旧登录字段与角色归属，并以 `sourceRows` 优先补齐店铺字段历史；不会批量替换 JSON、删除用户或删除角色：

```bash
COGENTIA_DEPLOY_ENV=/absolute/path/to/deploy.env bash scripts/repair-legacy-data.sh

COGENTIA_DEPLOY_ENV=/absolute/path/to/deploy.env \
CONFIRM_LEGACY_DATA_REPAIR=YES_REPAIR_LEGACY_DATA \
VERIFIED_POSTGRES_BACKUP=/absolute/path/to/verified.dump \
bash scripts/repair-legacy-data.sh --apply
```

  apply 只允许 resolved project 为 `cogentia-local` 或 `cogentia-staging`，wrapper 会把经两次校验的备份复制进目标 backend 容器，并把精确 deployment/project identity 传给维护命令；裸 `DATABASE_URL` 写入会被拒绝。

## 预发部署

目标假设：单台服务器、Docker Compose、PostgreSQL 命名数据卷。

部署目录应是私有 Git remote 的 checkout，而不是 rsync/scp 同步出来的散文件目录。服务器仅保留未入库的 `.env` 与 Docker volume 中的 PostgreSQL 数据；源码、脚本、Compose 配置都通过 Git 追踪。

共享服务器的 SSH、真实公网地址、路径前缀、端口、Nginx 片段、Compose project、volume 和其他项目占用资源不保存在本仓库。统一读取：

```text
/Users/junyu/DevProjects/SC Server Info/tencent cloud 1
```

部署前先读该目录下的 `server-access.md` 和 `cogentia/README.md`。不要把其中的真实服务器值、密钥、端口占用或其他项目资源复制回本仓库。

通用服务器要求：

- Docker Engine 和 Docker Compose Plugin
- 至少 1 vCPU / 1GB RAM
- 可写磁盘用于 Docker volume

本地或新环境首次配置：

```bash
cp .env.example .env
```

编辑 `.env`，至少替换：

```bash
AUTH_SECRET=$(openssl rand -hex 32)
```

部署脚本只按以下顺序解析 Cogentia 自己的 env 文件：

1. `COGENTIA_DEPLOY_ENV` 指定的文件。
2. 当前 checkout 内的 `.env`。

不会再自动回退读取任何共享目录或其他项目的配置。所选文件必须包含
`COGENTIA_DEPLOYMENT_ID=cogentia`，且 `COMPOSE_PROJECT_NAME` 只允许
`cogentia-local` 或 `cogentia-staging`；Compose 命令会清除调用 shell 中可能来自 Trada、HWSC
或其他项目的数据库/端口/密钥变量，再从该文件加载。部署 env 中禁止设置
`DATABASE_URL`，后端只使用 Compose 注入的离散 PostgreSQL 服务身份。

一次性建立新服务器 checkout 时：

```bash
git clone <private-cogentia-remote> <server-checkout-dir>
cd <server-checkout-dir>
cp .env.example .env
```

编辑 `.env`，填入该服务器自己的真实部署值和强随机 `AUTH_SECRET`。`.env` 必须留在服务器本地，不能提交、不能复制到仓库文档或审计日志中。

服务器发布必须提供 HMAC 验证证明。可信验证机先在干净提交上执行 `bash scripts/check-all.sh --emit-attestation /secure/release-attestation.json`，再用 `scp /secure/release-attestation.json deploy@server:/secure/release-attestation.json` 传递证明；可用 `node scripts/release-attestation.mjs verify /secure/release-attestation.json <完整40位SHA>` 校验。验证机环境与服务器部署 env 分别从密钥管理系统注入同一 `RELEASE_ATTESTATION_KEY`（至少 32 字符的独立强随机值，禁止共用 `AUTH_SECRET`）。轮换须同步两端并重新签发；签名不符、SHA 不符、缺失或超过 15 分钟均失败关闭。详见 [发布流程](docs/component-releases.md)。

全新服务器在确认该项目没有容器和 PostgreSQL 数据卷后，使用 `bash scripts/staging-release-up.sh <完整40位SHA> --bootstrap --scope all` 首次初始化，可先加 `--plan-only` 预演。首次发布缺失证明也默认拒绝，只有显式设置 `CONFIRM_BOOTSTRAP_WITHOUT_ATTESTATION=YES` 才允许无证明 bootstrap。已有资源时该入口会拒绝初始化；后续更新使用下方普通发布入口。

隔离本地环境（`COMPOSE_PROJECT_NAME=cogentia-local`）启动：

```bash
bash scripts/staging-up.sh
```

已有服务器预发环境（`COMPOSE_PROJECT_NAME=cogentia-staging`）的应用更新只接受完整 40 位 commit SHA，并从该 commit 的不可变归档构建；直接运行 `staging-up.sh` 会失败关闭：

```bash
git rev-parse HEAD
bash scripts/staging-release-up.sh <full-40-character-commit-sha> --attestation /secure/release-attestation.json
```

构建但不启动：

```bash
bash scripts/staging-build.sh
```

停止（仅限本任务独占的临时服务；共享服务按[清理规则](docs/development-standards.md#34-本地运行验收与示例数据)处理，保留数据卷）：

```bash
bash scripts/staging-down.sh
```

健康检查：

```bash
curl "http://127.0.0.1:${STAGING_HTTP_PORT:-8080}/health"
```

前端通过 Nginx 提供静态文件，并将 `/api` 代理到后端。`/live` 只表示进程存活；容器与发布使用的 `/health` 会查询 PostgreSQL，就绪时返回 200，数据库不可用时返回 503。

## PostgreSQL 备份与恢复

Compose 中的 PostgreSQL 服务使用命名卷持久化。备份脚本在容器内执行 `pg_dump -Fc`，将档案落盘到宿主机后再用 `pg_restore --list` 校验：

```bash
COGENTIA_DEPLOY_ENV=/path/to/deploy.env bash scripts/backup-postgres.sh
```

备份同时生成并验证 `.sha256` 和 `.manifest.json`（哈希、字节数、时间、PostgreSQL 版本与身份、解码结果）。恢复前必须停止 backend，且来档必须有匹配的 `.sha256`；旧档仅能用 `--allow-unverified-archive` 显式接受缺失校验和，错误校验和不能绕过。恢复前还会检查宿主机与数据库卷的空间余量。恢复脚本先验证传入档案，要求输入 `RESTORE`，再为目标库当前状态创建并用 `pg_restore --list` 校验一份独立的 `pg_dump -Fc` 回滚备份；只有这份新备份成功后，才会终止目标库的其他连接并完整重建 `public` schema，然后以 `--clean --if-exists --exit-on-error --single-transaction` 恢复：

```bash
COGENTIA_DEPLOY_ENV=/path/to/deploy.env scripts/compose.sh --env-file /path/to/deploy.env -f docker-compose.staging.yml stop backend
COGENTIA_DEPLOY_ENV=/path/to/deploy.env scripts/compose.sh --env-file /path/to/deploy.env -f docker-compose.staging.yml up -d postgres
COGENTIA_DEPLOY_ENV=/path/to/deploy.env bash scripts/restore-postgres.sh backend/backups/cogentia-YYYYMMDD-HHMMSS.dump && \
COGENTIA_DEPLOY_ENV=/path/to/deploy.env scripts/compose.sh --env-file /path/to/deploy.env -f docker-compose.staging.yml start backend
```

不要在恢复前执行 `staging-down.sh` 或 `docker compose down`：恢复依赖正在运行且挂载原 `postgres-data` 卷的 PostgreSQL 服务。恢复脚本会拒绝 PostgreSQL 未运行、未就绪、backend 仍在运行，或当前库回滚备份创建/校验失败的环境。`public` schema 会被整体删除并重建，因此备份之后新增的表、索引及数据不会混入恢复态。档案导入在单个事务内完成；若导入失败，事务会回滚且不会留下半恢复对象，失败 trap 会重新校验回滚档并自动尝试一次恢复；无论回滚成功或失败，原恢复操作都保持非零退出并明确报告结果。回滚失败仍可能留下空 schema，必须保持 backend 停止并人工恢复；SIGKILL、主机断电不能被 trap 保证覆盖。

两个脚本均按部署约定解析 `COGENTIA_DEPLOY_ENV`/`.env`，并将同一个、已验证项目身份的 env 文件交给 Compose。容器内的 `pg_dump`/`pg_restore` 始终使用初始化 Compose PostgreSQL 服务的 `POSTGRES_USER` 和 `POSTGRES_DB`；如果文件内同时设置的 `PGUSER`/`PGDATABASE` 与之不同，脚本会明确拒绝，不会静默备份或恢复到另一个目标。调用 shell 中残留的同名变量不会覆盖该文件。后端容器使用离散 `PG*` 参数连接数据库，`POSTGRES_PASSWORD` 即使包含 `/`、`#`、`?`、`%` 等 URL 保留字符也无需手工编码。

从旧 SQLite 生产库一次性切换 PostgreSQL 的完整停写、核数与回滚步骤见 [docs/postgres-cutover.md](docs/postgres-cutover.md)。
切换后的权限冒烟请使用 `backend/scripts/select-cutover-smoke-user.mjs` 选取具备 `product.view` 的启用账号；该脚本已按实际 schema 将 `roles.permissions_json` 作为 TEXT 解析，不要在现场冒烟中对该列直接使用 JSONB 算子。

## 更新部署

交付顺序和“push 到 GitHub”的范围解释统一见[阶段与交付终点](docs/development-standards.md#阶段与交付终点)。精确 SHA 发布、空间预检、组件身份、线上核验与恢复命令统一见[前后端选择性发布](docs/component-releases.md)。仅更新文档不自动触发生产部署。

从旧 SQLite 部署首次升级到 PostgreSQL 版本时，不能直接执行普通 `staging-up.sh`。预检只检查当前 Cogentia Compose 项目的精确 PostgreSQL/SQLite 卷及其归属标签，不枚举或读取 Trada、HWSC 等其他项目的 SQL 卷。发现当前项目的遗留 SQLite 卷且未设置切换完成标志时会阻断启动。请先完整执行 [PostgreSQL 切换手册](docs/postgres-cutover.md)；只有迁移核数和后端验证全部通过后，才在部署 env 中设置 `COGENTIA_SQLITE_CUTOVER_DONE=true` 并启动。

如果部署目录不是 Git 仓库，先迁移为私有 remote 的 checkout，再恢复服务器本地 `.env`。不要继续用 rsync/scp 覆盖部署目录，否则无法可靠确认线上运行的 commit。

## 当前主要路由

路由与发布状态以 [`frontend/src/app/routes.ts`](frontend/src/app/routes.ts) 为准；实际访问还受角色页面范围与后端权限限制。

- **已发布**：`/workbench`、`/profit`、`/performance`、`/goods`、`/products`；销售数据 `/sales/volume`、对账、异常、退款、销售归属、月度统计、店铺与报价；库存 `/inventory`；内容 `/content` 及货品/视频/账号/导入子页；考核 `/assessment/documents`；AI 分析 `/integration/ai-analysis`、外部接口 `/integration/external-api`、飞书集成；个人账户、用户、角色与操作日志。
- **预览**：`/sales/data-import`、`/integration/import-templates`、动态月结工作区 `/month-close/:settlementMonth`。
- **保留**：`/month-close`、平台连接 `/integration/connectors` 及其他声明为 `reserved` 的入口，不因实现了部分后端能力而视为发布。
- `/sales-units`、`/integration/api-keys` 等旧地址按路由规则重定向；新链接使用当前路径。

## 电商价格日历

店铺报价页另提供[电商价格日历](docs/price-calendar.md)：按真实产品规格与店铺维护上架价、排期活动和三类客群试算，支持显式计算顺序、前序步骤基准与逐日联动。它不写入正式订单或结算，页面范围沿用店铺报价，价格读写受后端报价权限和月结锁约束。

## 出库核对与可靠读取

明细模式使用紧凑摘要；销售归属默认展示订单与未分配数量，批量录入在侧面板中。导入显示文件、映射、检查、确认四个阶段及未满足条件；选填映射可展开。异常页只接受最新查询，加载和失败不显示事实性零值，修复后可返回原筛选及选中记录核查最新状态。

MCP 以目标日期/货品明细及同月包裹关联行计价，明细先在数据库分页。明确仓库的出库汇总/明细可隔离其他仓库失败批次；全仓筛选和跨仓销售投影仍受一致性保护。个人凭证随持有人启用状态、页面与字段权限实时失效或收窄，详见 [MCP 契约](docs/api/mcp.md)。

当前没有应到仓库×业务日及截止规则，页面与 MCP 统一提示 **覆盖未核验，不可作为正式全仓日报**。导入行数和金额完整性不证明仓库到齐，无记录不等于零出库。后续覆盖配置需先明确应到范围、时区、截点及人工确认零业务的证据，不能从已有数据推造规则。

## 当前边界

- 平台连接中心当前暂停发布，导航入口和原连接配置页均不向业务流程开放；既有代码、
  服务端配置草稿和加密凭据继续保留，不删除、不回显。销售额和销量的正式口径继续以
  已确认的仓库出库数据为准。后续重新启动平台接入时，可在现有七个平台接入档案、
  可中断续接草稿和版本化加密凭据基础上继续实施真实同步 Adapter。
- 内容管理工作台已正式发布，提供统一视频、账号/达人、业务标签、趋势和平台支付 ROI；
  正式平台适配器和生产可用的手工导入通道仍未开放，外部与手工来源必须如实显示
  “未配置/待验证”。本地验收数据只能由显式 fixture 写入且标记为手动来源。
  完整口径和接入边界见
  [docs/content-management.md](docs/content-management.md)。
- 平台连接凭据按独立权限加密保存且不回显；个人 MCP API Key 有本人专用读取入口，列表和审计不返回原文，旧凭证无密文时不能恢复。两类凭据边界见 [MCP 契约](docs/api/mcp.md)，`.env` 不应提交。
- 产品中心与货品中心已作为正式系统使用：产品承载成本/价格/单位/库存绑定，货品承载货品编号及组成产品；底层旧销售单元命名仍在兼容期，必须按 [CLAUDE.md](CLAUDE.md) 的“正式使用须知”执行备份与数据保护。
- 利润和业绩读取页面已经发布，月结入口仍为保留状态；其中受控写操作仍由 `ENABLE_FUTURE_WRITE_APIS=false` 默认封口。正式开放这些写能力前必须完成口径确认、端到端 UAT、恢复演练和发布决策（见 [CLAUDE.md](CLAUDE.md)“财务写能力正式开放前必做”）。
- 商务销售审批已支持草稿、附件、本人映射及提交飞书已有流程，入口在销售月度统计页；不创建或修改飞书审批定义。实际第三方写权限与真实回执需单独核验，见[商务销售审批](docs/sales-approval.md)。

## 文档导航

- [docs/function-status.md](docs/function-status.md)：模块实现依据、声明状态与待验证边界。
- [docs/component-releases.md](docs/component-releases.md)：部署、容量与失败恢复。
- [docs/shared-maintenance-tools.md](docs/shared-maintenance-tools.md)：已入库运维工具及未入库边界。

- [AGENTS.md](AGENTS.md)：强制工程与数据安全契约。
- [docs/development-standards.md](docs/development-standards.md)：日常开发、评审、验收与发布的统一执行入口。
- [CLAUDE.md](CLAUDE.md)：长期背景、已知边界和开放前清单。
- [docs/architecture.md](docs/architecture.md)：当前模块、依赖方向和 Adapter seam。
- [docs/content-management.md](docs/content-management.md)：内容管理的行粒度、指标、页面、权限与数据接入边界。
- [UI_SYSTEM_CONTRACT.md](UI_SYSTEM_CONTRACT.md)：UI 分层、交互和验收规则。
- [docs/api/README.md](docs/api/README.md)：API envelope 与契约维护说明。
- [docs/postgres-cutover.md](docs/postgres-cutover.md)：仅用于旧 SQLite → PostgreSQL 切换。

`docs/reports/`、`docs/superpowers/` 和 `.superpowers/` 保存历史报告与计划，可能出现
旧 SQLite、旧路由或阶段性结论；阅读时以文件日期为上下文，不应覆盖上述活文档。

## 共享主机备份运维

七天每日保留、Cogentia 发布恢复点保护、容量预检与本机状态检测的现有源码范围见[运维工具边界](docs/shared-maintenance-tools.md)。完整安装/回退源码已纳入本次整合，入口见[运维说明](scripts/shared-maintenance/README.md)；源码入库不代表服务器已更新。运行容器生效、中断、特殊备份删除及外部存储/告警的授权规则统一见 [AGENTS.md](AGENTS.md#共享主机备份运维)。

备份可配置 `BACKUP_REMOTE_TARGET`（rsync 目标）、`BACKUP_REMOTE_REQUIRED=true`（目标缺失/复制失败使整次备份失败，但保留本地档）、`BACKUP_ENCRYPTION_KEY_FILE`（限权口令文件，用 GPG AES256 生成 `.dump.gpg`）。加密时远端只复制密文及校验元数据，本地明文仍保留；未配置时仍为本地明文备份。普通备份可用 `node scripts/cogentia-backup-retention.mjs --backup-dir /absolute/backup-dir` 预览，获批后用 `CONFIRM_BACKUP_RETENTION=YES node scripts/cogentia-backup-retention.mjs --backup-dir /absolute/backup-dir --apply` 执行；最近四份、七天窗口、pin、特殊恢复点与所有发布目录受保护。失败语义和解密说明见 [备份保留规则](docs/release-backup-retention.md)。这些是脚本能力，未证明异地存储已配置或恢复演练已完成。
