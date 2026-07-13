# Cogentia UX、RBAC 与数据契约收口 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复上一轮审计确认的导航归类、权限安全和前后端数据语义问题，并生成可随仓库版本管理的 Pencil 审计板。

**Architecture:** 后端先建立角色状态、授权上限、权限依赖和能力端点；前端消费这些真实边界，统一导航、只读操作、DTO 和错误语义。未开放模块保持只读并由能力端点门控，不在前端复制部署配置。

**Tech Stack:** React 19、TypeScript、Vitest、Express、legacy SQLite API、Pencil `.pen`、Codex in-app Browser。

## Global Constraints

- 不修改或清理用户 SQLite 数据；迁移默认路径只允许新增结构。
- 权限必须由后端强制，前端门控只用于清晰体验。
- 敏感金额、成本、价格、利润和提成无权限时不得出现在任何响应或审计读取结果。
- 前端 token 仍仅存内存/SharedWorker，不写 localStorage、sessionStorage 或 cookie。
- 未开放财务能力不补假数据；只做能力门控和准确说明。
- Design Tokens 数值不变；界面文案保持简体中文。

---

### Task 1: 后端 RBAC 安全边界

**Files:**
- Modify: `backend/src/app.ts`
- Modify: `backend/src/db/repositories/sqliteRepositories.ts`
- Modify: `backend/src/db/types.ts`
- Modify: `backend/src/auth/pagePermissionMap.ts`
- Modify: `backend/src/middleware/requestContext.ts`
- Test: `backend/tests/auth.test.ts`
- Test: `backend/tests/api.test.ts`
- Test: `backend/tests/page-permission-map.test.ts`

**Interfaces:**
- Produces: 角色启用状态进入 `AuthenticatedUser`；授权上限校验；权限依赖校验；`GET /api/capabilities`。
- Consumes: `response.locals.actorUser/user`、现有 permission registry 和 feature flag。

- [ ] **Step 1: 写失败回归测试**
  - 非系统管理员不能授予自己没有的权限、不能编辑自身角色、不能分配 `system_admin`、不能切换到权限超出自己的账户。
  - 新建用户未显式给角色返回 400。
  - 停用角色后登录返回 401，既有 token 的下一次请求也返回 401。
  - `sanitizeProfitRecord` 对字符串金额和嵌套字符串金额返回 `null`。
  - 写权限缺少对应查看权限时角色保存返回 400 并列出依赖。

- [ ] **Step 2: 验证测试按预期失败**
  - Run: `cd backend && npm test -- auth.test.ts api.test.ts page-permission-map.test.ts`
  - Expected: 新增断言因当前越权、角色状态和字符串脱敏行为失败。

- [ ] **Step 3: 实现最小安全边界**
  - 角色查询返回 `status`；`requestContext` 同时检查用户状态和角色状态。
  - 用户创建要求显式角色；管理接口根据 actor 计算可管理权限/角色上限。
  - 角色写入验证依赖，`sensitiveProfit = permissions.includes('profit.field.view')`。
  - 对所有命中的利润敏感键置空，不依赖运行时值类型。
  - 能力端点返回 `{ futureWriteApis: boolean }`，不泄漏密钥或环境变量。

- [ ] **Step 4: 运行聚焦测试并重构**
  - Run: `cd backend && npm test -- auth.test.ts api.test.ts page-permission-map.test.ts management-read-permissions.test.ts`
  - Expected: PASS。

### Task 2: 前端权限管理与导航归类

**Files:**
- Modify: `frontend/src/app/routes.ts`
- Modify: `frontend/src/design-system/layout/Sidebar/reservedCenters.ts`
- Modify: `frontend/src/features/core/CorePages.tsx`
- Modify: `frontend/src/api/services/users.ts`
- Test: `frontend/src/__tests__/app-routing.test.tsx`
- Test: `frontend/src/design-system/layout/Sidebar/Sidebar.test.tsx`
- Test: `frontend/src/__tests__/admin-interaction-redesign.test.tsx`

**Interfaces:**
- Consumes: 当前用户权限、后端角色/权限元数据。
- Produces: 发布状态门禁、产品域真实工作台、销售运营内店铺管理、用户页只读模式、角色依赖提示和会话即时刷新。

- [ ] **Step 1: 写失败 UI 测试**
  - `system.view` 无 `user.manage` 时不渲染所有写入口，handler 也不发请求。
  - 店铺管理位于销售运营中心，`platformShop.manage`/`sales.view`/`inventory.manage` 的可达性与后端一致。
  - 普通业务用户不会因 `/account/me` 在侧边栏看到系统管理中心。
  - 管理员导航不再按研发版本阶段分组，`preview/reserved` 页面不进入主导航。
  - 可见导航入口都由专用页面承接，不落入 `PlaceholderPage`。
  - 工作台 KPI 与待处理项来自产品/销售单元 API，不出现静态销售、利润、月结或提成数据。
  - 角色保存权限后，如果当前用户属于该角色，触发 `/api/auth/me` 并派发会话更新。
  - 删除角色确认文案说明“有启用用户时拒绝删除”。

- [ ] **Step 2: 验证测试失败**
  - Run: `cd frontend && npm test -- src/__tests__/app-routing.test.tsx src/design-system/layout/Sidebar/Sidebar.test.tsx src/__tests__/admin-interaction-redesign.test.tsx`

- [ ] **Step 3: 实现导航与管理 UI**
  - 将 `sales-shops` 的 `centerId/pageKey` 统一为 `sales.sales-shops`。
  - `/account/me` 保持可访问但从业务侧边栏移除。
  - 在 route/nav model 上增加 `released | preview | reserved`，侧边栏只显示 `released`。
  - 移除管理员专属的 1.0/development/2.0 导航阶段分组。
  - `CoreDashboardPage` 请求产品和销售单元真实数据，展示资料完整度、缺失版本、未关联商品和最近更新时间。
  - `UserListPage` 以 `usePermission('user.manage')` 双重门控按钮和 handlers。
  - 角色权限 UI 展示依赖/高敏感说明并在所有角色写入后刷新当前会话。

- [ ] **Step 4: 运行聚焦测试**
  - Expected: PASS，无 act warning 或未处理请求。

### Task 3: 前端数据契约与真实状态

**Files:**
- Modify: `frontend/src/api/types.ts`
- Modify: `frontend/src/api/client.ts`
- Modify: `frontend/src/api/errorGuidance.ts`
- Modify: `frontend/src/api/services/products.ts`
- Modify: `frontend/src/api/services/channelQuotes.ts`
- Modify: `frontend/src/api/services/profitDashboard.ts`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/features/product/ProductDetailPage.tsx`
- Modify: `frontend/src/features/sales-ops/ChannelQuotePage.tsx`
- Modify: `frontend/src/features/profit/ProfitDashboardPage.tsx`
- Test: matching existing frontend test files.

**Interfaces:**
- Consumes: `ApiMeta`、`ApiError.requestId`、`GET /api/capabilities`、产品详情真实库存、当前权限。
- Produces: 区分缺失/脱敏/未接入的稳定 DTO 和 UI 状态。

- [ ] **Step 1: 写失败契约测试**
  - API error 保留 requestId；429 和业务型 403 得到准确提示。
  - 产品总库存为分仓数量之和；不生成固定月结月份。
  - 无库存权限显示 NoPermission；有权限但无行显示 Empty。
  - 产品详情导出产生真实下载行为。
  - future writes 关闭时，报价/费用/月结/归因/提成写入口隐藏并显示统一只读说明。
  - 报价/利润脱敏字段类型允许 `null`/缺失并显示 `••••`。

- [ ] **Step 2: 验证测试失败**
  - Run: `cd frontend && npm test -- src/api/__tests__/client-session.test.ts src/api/__tests__/errorGuidance.test.ts src/features/product/ProductDetailPage.test.tsx src/features/sales-ops/ChannelQuotePage.test.tsx src/__tests__/app-routing.test.tsx`
  - Expected: 新增断言分别因 requestId 丢失、错误语义改写、合成月结状态、假导出或未来写入口仍可见而失败。

- [ ] **Step 3: 实现最小数据契约修复**
  - 对齐 meta/error 类型；按 code 优先生成错误说明。
  - normalizer 只从后端字段推导；用 `inventoryByWarehouse` 计算 KPI。
  - 用现有 XLSX 依赖生成产品详情工作簿；无真实实现则不显示导出入口。
  - 通过 capabilities service/context 统一门控未来写能力。
  - 加载已有达人佣金 endpoint；报价新增候选从商品主数据而不是既有报价推导。

- [ ] **Step 4: 运行聚焦测试**
  - Expected: PASS，DTO 不再用非空断言掩盖脱敏响应。

### Task 4: Pencil 审计板与浏览器视觉验收

**Files:**
- Create: `docs/design/cogentia-ux-rbac-data-alignment-board.pen`
- Create: `docs/design/cogentia-ux-rbac-data-alignment.png`

- [ ] **Step 1: 生成 Pencil 板**
  - 三个区：8 中心 IA、RBAC 授权链、前后端数据契约矩阵；使用现有 design tokens。

- [ ] **Step 2: 在 Pencil 桌面端打开并检查**
  - 检查文本不裁切、卡片不重叠、层级清晰；保存 `.pen`。

- [ ] **Step 3: 浏览器验证**
  - Flow: 登录 → 侧边栏 → 产品详情 → 店铺管理 → 用户只读/角色管理 → 未开放模块。
  - 采集桌面与窄屏截图，检查控制台、空态、权限态、导航和交互。

### Task 5: Review、全量验证与发布

- [ ] **Step 1: 独立代码 review**
  - 对照本规格和 AGENTS/CLAUDE 安全契约，处理所有 Critical/High/Medium 发现。

- [ ] **Step 2: 全量验证**
  - Backend: `npm run typecheck && npm test && npm run build && npm run lint && npm audit`
  - Frontend: `npm run typecheck && npm test && npm run build && npm run lint && npm audit`
  - Compose: `AUTH_SECRET=<strong-temporary-secret> docker compose -f docker-compose.staging.yml config`
  - Repo: `git diff --check`。

- [ ] **Step 3: 提交、推送和部署**
  - 仅在 review 与验证通过后提交。
  - Push `main`，更新 `codex/ui-system-p1-6-complete`，在服务器 `/opt/cogentia/current` fast-forward。
  - 运行 `scripts/require-staging-env.sh` 与 `scripts/staging-up.sh`，保留服务器 `.env` 和数据文件。

- [ ] **Step 4: 线上复验**
  - 检查本机 `http://127.0.0.1:18080/health`、公网 `https://111.231.23.215/cogentia/health`。
  - 登录页面、关键导航与 live bundle 包含新增文案/行为。
