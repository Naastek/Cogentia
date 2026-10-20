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
  使用 Nginx 提供静态资源并反代 `/api`。前后端可独立更新；业务模块仍在同一个前端应用和后端进程内。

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
- `backend/src/workflows`：导入、销售、退款、对账、月结历史读取、销售月度统计等跨表业务流程。
- `backend/src/db/repositories/postgresRepositories.ts`：参数化 SQL、事务内数据访问和投影。
- `backend/src/db/migrate.ts`：加法式 schema 迁移。
- `backend/src/db/seed.ts`：幂等补齐基础角色、权限及基础仓库行，不覆盖已有数据。

关键规则：

- Repository 和 Workflow 不得依赖 Express。
- Repository 不得依赖 `app.ts` 或 middleware。
- 权限必须由后端 `requirePermission` / `requireAnyPermission` 强制。
- 多表写入必须在同一事务中完成；并发写使用行锁、advisory lock 或受测的重试策略。
- 敏感字段脱敏和 `ENABLE_FUTURE_WRITE_APIS` 均是后端边界，前端只能同步展示。
- CSV/XLSX 业务导入必须以后端保存的仓库当前模板（工作表、表头行、字段映射和版本）为唯一解析依据；
  前端不得用另一套解析器重新猜测或覆盖映射。XLSX 的 `dimension` 只可作为提示，真实单元格超出声明范围时仍须按模板读取并校验。

出库原件按仓库保留最新一份，轮换只清除旧文件字节，保留批次、解析行和审计。
月度合并复用已确认有效出库明细，不建立第二套事实库；权限、恢复与导出口径见
[`docs/outbound-source-files.md`](outbound-source-files.md)。

`app.ts` 与 `postgresRepositories.ts` 仍是较大的组合热点。后续拆分应围绕稳定业务接口
逐步下沉到 Workflow/Repository，而不是把 Express request/response 或数据库细节扩散到更多文件。

## 产品与货品领域边界

当前业务模型包含两个职责和权限都独立的主数据对象：

- **产品**是产品中心维护的实际产品，成本、价格体系、单位和库存绑定均关联到产品。
- **货品**是产品在仓库实际履约时对应的出库身份，以货品编号为正式标识，由一个或多个
  产品及数量组成。产品与货品分别使用各自的维护负责人。
- 不存在店铺专属 SKU；店铺、平台和出库数据使用同一个货品编号识别货品。
- `/api/products` 维护产品；`/api/goods` 维护货品。二者不得再合并为单一业务身份。
- 出库导入遇到未知编号时，在确认导入的同一事务内使用仓库提供的同一个货品编号，自动
  建立停用的待校正货品和持久化校正任务。货品维度销量立即可见；组成产品销量在组成关系确认后自动补充。

校正闭环从销售数据逐级回退到货品中心和产品中心；三个入口都使用“待校正”作为状态，处理阶段和责任角色单独表达：

1. 销售数据只读展示由未知货品编号产生的“待校正”记录，并引导进入货品中心，不在销售数据中维护主数据。
2. 电商经理在货品中心处理待校正货品或编辑已有货品：先关联已有产品并设置组成数量；确实没有对应产品时，只填写临时产品名称和组成数量并提交产品创建申请。系统生成 `PCR-*` 内部申请编号，该编号只用于流程追溯，不得写入产品编码、库存、成本或历史销售数据；已有货品在申请期间重新进入待校正状态。
3. 产品经理在产品中心的“待校正产品”队列分配正式产品编码并补齐产品主数据，或将申请退回货品中心。
4. 最后一个产品申请完成时，后端在同一事务中创建正式产品、回填货品组成、将待校正货品转为正式货品并关闭父任务。

`master_data_correction_tasks` 是该跨角色工作流的持久化事实来源，通过 `task_type` 区分货品校正和产品创建申请，通过 `parent_task_id` 保留父子追溯。任务表只新增数据，不覆盖既有产品、货品和历史出库事实。

数据库当前仍保留 `products`、`product_cost_versions`、`product_price_versions`、
`sales_units`、`sales_units_optional`、`sales_unit_components` 和
`sales_unit_warehouse_codes`，旧 `/api/products`、`/api/sales-units` 接口也继续存在。
其中 `products` 是产品事实来源；`sales_units` 与 `sales_units_optional` 是货品事实来源；
旧销售单元命名和货品编号映射仍作为接口及历史引用兼容层。

本阶段不执行破坏性数据迁移：不删除旧表，不批量改写既有主数据，不重写历史订单、库存、
报价、成本和导入记录。后续若增加稳定 `goods_id` 或回填兼容关系，必须使用加法式 schema，
并把数据回填放在默认关闭、备份优先、可核数和可审计的一次性流程中。

## 出库来源存储

出库 workflow 通过 `outboundSourceStorage.ts` 统一读取旧内嵌来源和版本化 artifact，保留现有事务、仓库隔离、权限与数据校验边界。追加式迁移不回填历史；新格式 writer 默认关闭，兼容 reader 始终可用。协议、启用条件及回退限制见[出库来源存储](outbound-source-storage.md)，不能把结构已加入代码当作新格式已上线或已验证节省空间。

## 店铺档案读取与删除检查

`GET /api/platform-shops` 只读取已保存的店铺档案，不计算业务引用，也不返回
`canHardDelete`、`hasReferences` 或 `deleteMode` 等临时删除结果。列表、选择器和
仓库匹配共用这条轻量读取路径。

管理员对已归档店铺发起删除时，前端才调用
`GET /api/platform-shops/:shopId/deletion-check`，该接口要求 `platformShop.manage`。
检查失败或仍有引用时不能确认永久删除；无引用时仍需用户确认。检查结果只用于当次交互，
不持久化，也不能作为删除凭据；真正删除仍在事务内锁定店铺并重新检查状态、历史身份和业务引用。

## 内容管理领域边界

“内容管理”是独立一级业务中心，不是平台连接配置页。它以规范视频为聚合根，把自营、
精选联盟达人和抖音小程序推广内容的外部身份、每日指标、产品、推广场景与用户标签统一到
同一条业务记录；多维表、总览、分组和单视频看板共享同一筛选与指标口径。

平台连接、授权、凭证和同步健康仍属于共享集成底座，不由内容模块配置或展示。内容模块
只以已确认手工 Excel 导入批次和当前分析事实作为可读来源证据。详细行粒度、ROI、权限、归并与数据接入边界见
[`docs/content-management.md`](content-management.md)。

## 数据、鉴权与能力开关

- Token 仅存在当前文档或 SharedWorker 的易失内存；同标签页刷新可通过易失 Worker
  恢复。`sessionStorage` 只保存不含令牌的标签页标识，Token 不得写入 Web Storage 或 cookie。
- 密码使用 scrypt；令牌使用 HMAC-SHA256，含 `tokenVersion` 和 `jti`。
- 页面可见性只影响有效权限投影，后端权限检查仍是最终授权边界。
- `GET /api/capabilities` 是前端判断写能力是否开放的事实来源：
  - `futureWriteApis`
  - `integrationWrites`
- 平台连接中心当前暂停发布，路由保留为 `reserved`，不进入业务导航；直接访问只显示
  暂停说明，不加载配置工作台。七个平台的接入档案、非密钥草稿和版本化加密凭据继续
  保留，数据库结构与后端安全边界不做破坏性回退。当前销售额和销量的正式事实来源是
  已确认的仓库出库数据；真实平台同步 Adapter 仍未接入，回调、店铺授权、数据验读、
  历史回补与持续监控不得人工标记完成。

## 校验与发布

完整本地门禁：

```bash
bash scripts/check-all.sh
```

门禁内容、验证记录有效期与复用规则见[开发规范](development-standards.md#验证记录与复用)，包括架构/UI 契约、脚本回归、前后端检查、浏览器金丝雀与漏洞审计。

Compose 配置另行校验：

```bash
POSTGRES_PASSWORD=verification-only-password \
AUTH_SECRET=verification-only-auth-secret-32-characters-minimum \
docker compose -f docker-compose.staging.yml config --quiet
```

部署必须使用服务器现有环境文件和 Git checkout。后端、数据库或实时数据流变更在重启前先执行
`scripts/backup-postgres.sh`；纯前端变更仍需运行环境预检、构建、容器健康和公网资源验证。
正式发布入口按线上各端版本选择 `auto/frontend/backend/all`，保留未更新端的真实 SHA、镜像和容器身份；后端更新自动备份，PostgreSQL 不随应用更新重建。详见 [前后端选择性发布](component-releases.md)。

## 文档层级

- `AGENTS.md`：不可违反的工程与安全契约。
- `docs/development-standards.md`：日常开发、评审、验收和发布的统一执行流程。
- `CLAUDE.md`：长期项目背景、已知边界和工作指南。
- `README.md`：开发、运行、部署与当前产品入口。
- `UI_SYSTEM_CONTRACT.md`：当前 UI 分层和交互约束。
- `docs/api/openapi.yaml`：维护中的公开接口契约子集；运行时端点还必须以
  `backend/src/app.ts`、权限测试和 workflow 测试交叉确认。
- `docs/reports`、`docs/superpowers`、`.superpowers`：历史报告、计划和执行证据，
  可能描述当时的 SQLite 或旧路由，不作为当前运行事实。

## 考核文档与飞书读取

`backend/src/workflows/assessment` 承担飞书只读适配、字段规范化、快照同步与打印文档生成；`backend/src/http/assessmentRoutes.ts` 在应用身份中强制考核与集成权限。账号绑定在后端限制员工可见人员，来源ID不按名字合并。`server.ts` 启动调度轮询，实际拉取按 `syncSchedule.ts` 的时区、日期及时间窗口判断，数据库租约协调手动与自动任务。前端考核中心和飞书集成使用公共 Design System，文档在无脚本的 iframe 中预览。接入步骤、来源契约和上线授权见 [考核中心与飞书集成](assessment-center.md)。

供应链以独立版本台账与校验引擎读取飞书数据，旧库存快照及外部 MCP 维持原语义，详见[供应链库存](supply-chain.md)。商务销售审批通过专用 HTTP 路由和 workflow 提交已有飞书流程，详见[商务销售审批](sales-approval.md)；两者均不改变通用平台连接中心的保留状态。
