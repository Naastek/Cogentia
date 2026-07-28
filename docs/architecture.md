# Cogentia 当前架构

本文描述仓库当前实现，而不是目标蓝图。架构约束以
[`scripts/verify-architecture.mjs`](../scripts/verify-architecture.mjs) 和测试为可执行事实；
业务安全约束以 [`AGENTS.md`](../AGENTS.md) 为最高优先级。

## 运行形态

Cogentia 是一个模块化单体，不是多 App 或微服务系统：

- 前端：React 19 + Vite 7 + TypeScript，单一应用入口。
- 后端：Express 4 + TypeScript，单一 HTTP 进程。
- 数据库：PostgreSQL 17，通过 `pg` 连接池访问。
- 部署：Docker Compose 启动 PostgreSQL、backend、frontend 三个服务；frontend
  使用 Nginx 提供静态资源并反代 `/api`。

## 前端模块与依赖方向

```text
App composition
  ├─ features
  │   └─ business-components
  ├─ business-components
  │   └─ design-system
  ├─ api services
  └─ app adapters ──> design-system seams

design-system ──> primitives / shared lib
```

主要目录：

| 目录 | 职责 |
|---|---|
| `frontend/src/app` | 路由注册、base path、应用级适配器和组合逻辑 |
| `frontend/src/features` | 按业务中心组织的页面实现 |
| `frontend/src/business-components` | 跨页面复用、带业务语义的深模块 |
| `frontend/src/design-system` | 无业务 API 依赖的通用交互、布局、组件和模式 |
| `frontend/src/api` | HTTP client、错误归一化、后端接口适配 |
| `frontend/src/lib` | 权限、URL state、状态映射等共享实现 |

关键规则：

- Design System 不得依赖 `features`、`app` 或 `api`。
- Business Components 不得反向依赖 Feature 实现。
- Feature 不得深层导入另一个 Feature；需要复用时应下沉到
  `business-components`、`design-system` 或 `lib`。
- `frontend` 与 `backend` 不得互相导入。
- 文件依赖图不得形成循环。

Design System 需要应用行为时，在 Design System 一侧定义小接口，在 `app`
提供生产 Adapter。例如：

- `AppNavigationAdapter`：将逻辑路径解析为带部署 base path 的链接。
- `TablePreferenceAdapter`：加载、保存和重置用户/系统表格偏好。

测试通过 Provider 注入 Adapter；没有 Provider 的独立 DataTable 会安全退化为代码默认值，
不会发出偏好读写请求。

声明式路径、路由元数据和发布状态的权威来源是
[`frontend/src/app/routes.ts`](../frontend/src/app/routes.ts)。实际页面访问还要结合角色
`visiblePages`、路由角色门和后端 `pagePermissionMap` 的有效权限投影；后端是最终授权边界。
`released`、`preview` 和 `reserved` 是产品状态，不应由页面是否已有占位 UI 推断。

## 后端模块与依赖方向

```text
HTTP composition (app.ts)
  ├─ middleware / auth / audit
  ├─ workflows
  └─ repositories
       └─ PostgreSQL
```

主要职责：

- `backend/src/app.ts`：HTTP 路由组合、权限门、响应 envelope、脱敏和错误映射。
- `backend/src/middleware`：请求身份、RBAC 和统一错误处理。
- `backend/src/workflows`：导入、销售、退款、对账、锁账等跨表业务流程。
- `backend/src/db/repositories/postgresRepositories.ts`：参数化 SQL、事务内数据访问和投影。
- `backend/src/db/migrate.ts`：加法式 schema 迁移。
- `backend/src/db/seed.ts`：幂等补齐基础角色、权限及基础仓库行，不覆盖已有数据。

关键规则：

- Repository 和 Workflow 不得依赖 Express。
- Repository 不得依赖 `app.ts` 或 middleware。
- 权限必须由后端 `requirePermission` / `requireAnyPermission` 强制。
- 多表写入必须在同一事务中完成；并发写使用行锁、advisory lock 或受测的重试策略。
- 月结锁、敏感字段脱敏和 `ENABLE_FUTURE_WRITE_APIS` 均是后端边界，前端只能同步展示。

`app.ts` 与 `postgresRepositories.ts` 仍是较大的组合热点。后续拆分应围绕稳定业务接口
逐步下沉到 Workflow/Repository，而不是把 Express request/response 或数据库细节扩散到更多文件。

## 数据、鉴权与能力开关

- Token 仅存在当前文档或 SharedWorker 的易失内存；同标签页刷新可通过易失 Worker
  恢复。`sessionStorage` 只保存不含令牌的标签页标识，Token 不得写入 Web Storage 或 cookie。
- 密码使用 scrypt；令牌使用 HMAC-SHA256，含 `tokenVersion` 和 `jti`。
- 页面可见性只影响有效权限投影，后端权限检查仍是最终授权边界。
- `GET /api/capabilities` 是前端判断写能力是否开放的事实来源：
  - `futureWriteApis`
  - `integrationWrites`
- 平台连接中心当前支持七个平台的官方接入档案、非密钥草稿、版本化加密凭据、
  平台专属配置步骤、数据域说明和官方页面入口；配置草稿保存在连接记录的
  `data_json` 内，并以 revision 做乐观并发控制。草稿请求采用严格字段白名单，只允许
  当前步骤、步骤状态和官方任务勾选，不允许备注、密钥、令牌或任意文本进入普通草稿。
  “文档可申请”“人工已操作”与“Adapter 已验权/分析就绪”是三个独立状态。真实平台
  同步 Adapter 尚未接入，回调、店铺授权、数据验读、历史回补与持续监控不得人工标记完成。

## 校验与发布

完整本地门禁：

```bash
bash scripts/check-all.sh
```

该命令会运行：

1. 架构检查器的正反向测试。
2. 全仓生产源码架构扫描。
3. 前后端依赖安装、typecheck、test、build、lint。
4. 前后端 `npm audit`。

Compose 配置另行校验：

```bash
POSTGRES_PASSWORD=verification-only-password \
AUTH_SECRET=verification-only-auth-secret-32-characters-minimum \
docker compose -f docker-compose.staging.yml config --quiet
```

部署必须使用服务器现有环境文件和 Git checkout。后端、数据库或实时数据流变更在重启前先执行
`scripts/backup-postgres.sh`；纯前端变更仍需运行环境预检、构建、容器健康和公网资源验证。

## 文档层级

- `AGENTS.md`：不可违反的工程与安全契约。
- `CLAUDE.md`：长期项目背景、已知边界和工作指南。
- `README.md`：开发、运行、部署与当前产品入口。
- `UI_SYSTEM_CONTRACT.md`：当前 UI 分层和交互约束。
- `docs/api/openapi.yaml`：维护中的公开接口契约子集；运行时端点还必须以
  `backend/src/app.ts`、权限测试和 workflow 测试交叉确认。
- `docs/reports`、`docs/superpowers`、`.superpowers`：历史报告、计划和执行证据，
  可能描述当时的 SQLite 或旧路由，不作为当前运行事实。
