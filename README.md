# 凝识零售业务操作系统

“凝识”为公司名。凝识零售业务操作系统是公司内部正式使用的 Simplified Chinese 业务系统。前端为 Vite/React，后端为 Express + SQLite，含真实登录/RBAC、SQLite 持久化与审计。

模块开放状态（1.0 进行中）：

- **产品中心（已正式使用）**：产品档案、产品目录字典、成本/价格版本、销售单元、产品关联等。此模块数据为真实生产数据，需按正式系统对待（备份、权限、数据一致性均生效）。
- **财务/经营模块（开发中，暂未正式开放）**：利润看板、月结结算、销售导入入账、业绩归因、提成等仍在完成 1.0，未对外正式开放；其后端校验、锁账与脱敏边界已就位，但端到端业务尚未跑通（见“当前边界”）。

## 本地开发

```bash
cd frontend
npm ci
npm run dev
```

```bash
cd backend
npm ci
npm run dev
```

前端默认连接本地后端。如需调整 API 地址：

```bash
VITE_API_BASE_URL=http://127.0.0.1:8787/api npm run dev
```

默认种子账号（登录使用“登录账号”，不是邮箱）：

- 管理员：`junyu / Admin123321`
- 其他角色账号使用初始密码 `Demo123!`，首次登录后强制修改密码。
- 账号与角色映射以 `backend/src/db/seed.ts` 中的 `seedUsers` 为准。

> 以上为初始化种子/演示账号。正式使用前必须删除或重置这些默认密码，并设置强随机 `AUTH_SECRET`。

## 检查

```bash
bash scripts/check-all.sh
```

该脚本会安装前后端依赖并运行 typecheck、test、build、lint、npm audit。

## 数据删除与归档规则

产品、商品 SKU、角色、财务、成本、价格、利润、提成、导入和月结相关数据均按正式业务数据处理，删除必须遵守：

- 默认删除动作是**归档**，不得直接物理删除已有业务引用的数据。
- 后端负责判断引用关系并返回 `deleteMode`、`hasReferences`、`canHardDelete`；前端只能据此展示“归档”或“彻底删除”按钮，不能自行决定是否可物理删除。
- 有成本、价格、销售单元、销售单元组成、产品关联、账务、导入或审计引用的数据只能归档。归档后仍保留在主库中，用于历史查询、报表、审计和恢复。
- 已归档且确认无引用的草稿/孤立数据，才允许在二次确认后物理删除。
- 备份不是删除池。SQLite 备份只用于灾难恢复和回滚校验，不能把仍有业务引用的数据从主库物理删除后只留在备份中。

## 运行时安全开关

- `ENABLE_FUTURE_WRITE_APIS=false`：默认关闭尚未正式开放的未来阶段写接口。财务、月结、业绩、提成等模块正式开放前，不得在预发/生产打开。
- `ENABLE_SEED_PERMISSION_SYNC=false`：默认不自动扩写既有 `system_admin` 权限，避免 seed 覆盖用户维护的权限配置；确需同步时必须显式打开并先备份。
- `ENABLE_LEGACY_DATA_REPAIR=false`：历史数据修复默认关闭，生产环境禁止开启；一次性修复必须先备份并单独验证。

## 预发部署

目标假设：单台云服务器、Docker Compose、SQLite 持久化卷。

服务器要求：

- Docker Engine 和 Docker Compose Plugin
- 至少 1 vCPU / 1GB RAM
- 可写磁盘用于 Docker volume

首次配置：

```bash
cp .env.example .env
```

编辑 `.env`，至少替换：

```bash
AUTH_SECRET=$(openssl rand -hex 32)
STAGING_HTTP_BIND=127.0.0.1
STAGING_HTTP_PORT=18080
CORS_ORIGIN=https://111.231.23.215
VITE_API_BASE_URL=/cogentia/api
VITE_APP_BASE_PATH=/cogentia
VITE_ASSET_BASE=/cogentia/
```

启动：

```bash
bash scripts/staging-up.sh
```

构建但不启动：

```bash
bash scripts/staging-build.sh
```

停止：

```bash
bash scripts/staging-down.sh
```

健康检查：

```bash
curl http://127.0.0.1:18080/health
```

前端通过 Nginx 提供静态文件，并将 `/api` 代理到后端。后端健康检查为 `/health`。

### 共享服务器资源占用

部署到 `111.231.23.215` 时，Cogentia 使用独立前缀和 loopback 端口，避开 Trada 与 HWSC：

- 公网入口：`https://111.231.23.215/cogentia/`
- 公网 API：`/cogentia/api/*`
- 公网健康检查：`/cogentia/health`
- 服务器目录：`/opt/cogentia/current`
- Docker Compose project：`cogentia-staging`
- 宿主机监听：`127.0.0.1:18080`（由 Nginx `/cogentia/` 反代）
- Compose 内部后端端口：`8787`
- SQLite volume：`cogentia-staging_sqlite-data`（数据库路径 `/data/staging.sqlite`）
- 运行配置：`/opt/cogentia/current/.env`

该部署不得复用 Trada 的 `/`、`/login`、`/passauth/`、`/formdesk/`、`/stoka/`、`/seal/`、`/internal/passauth/`、`127.0.0.1:5176`、`8791`、`3000`、`8792`，也不得复用 HWSC 的 `/hwsc/`、`/hwsc/api/*`、`127.0.0.1:3101`。

共享服务器上的公网健康检查：

```bash
curl -k https://111.231.23.215/cogentia/health
```

## SQLite 备份与恢复

本地开发备份：

```bash
bash scripts/backup-sqlite.sh
```

Docker volume 备份必须使用 SQLite 在线备份接口，不能只复制 `/data/staging.sqlite` 主文件，否则 WAL 中尚未 checkpoint 的写入可能丢失：

```bash
docker compose -f docker-compose.staging.yml exec backend \
  sqlite3 /data/staging.sqlite ".backup '/data/staging-backup.sqlite'"
docker compose -f docker-compose.staging.yml cp backend:/data/staging-backup.sqlite ./staging-backup.sqlite
```

恢复时先停止服务，再替换 SQLite 文件，最后重新启动：

```bash
bash scripts/staging-down.sh
# 替换 Docker volume 内的 /data/staging.sqlite
bash scripts/staging-up.sh
```

## 更新部署

```bash
git pull
bash scripts/staging-up.sh
```

当前工作区不是 Git 仓库时，使用同等方式同步文件后运行 `scripts/staging-up.sh`。

## 路由

- `/`、`/dashboard`
- `/products/:productId`
- `/channel-quotes`
- `/profit-dashboard`
- `/sales-import`
- `/inventory`
- `/month-close`
- `/performance`
- `/system/users-roles`
- `/data-integration/api-keys`
- `/dev/design-system`

## 当前边界

- 不连接真实第三方 API。
- 不保存真实密钥；`.env` 不应提交。
- 产品中心已作为正式系统使用，产品/成本/价格等为真实数据，必须按 [CLAUDE.md](CLAUDE.md) 的“正式使用须知”执行备份与数据保护。
- 财务/经营模块尚未完成 1.0、暂未正式开放；相关写接口默认由 `ENABLE_FUTURE_WRITE_APIS=false` 封口。在该模块正式开放前，必须先完成其端到端落账与对账（见 [CLAUDE.md](CLAUDE.md)“财务模块正式开放前必做”）。SQLite 在 1.0 阶段承载真实产品数据，是否作为长期财务账套需在财务模块开放前评估。
- 报价单 / OA 深度审批流程仍不在本阶段实现。
