# M1 页面与状态静态目录（2026-10-22）

> 本表是当前工作区源码的静态枚举。`released`、`preview`、`reserved` 是 `routes.ts` 的声明，不代表已部署或实测。所有实际运行、数据、角色、浏览器状态均为 **evidence-pending**。

盘点：声明路由 45 条，动态参数模板 4 条，共 49 条；旧路径重定向 25 条。路由状态：released 34，preview 3，reserved 12。`/sales-units` 同时声明为 reserved，但被同路径旧重定向抢先匹配，直达实际跳到 `/goods`。

## 方法与访问边界

- 来源：`frontend/src/app/routes.ts:42-260` 的声明、动态匹配、旧路径；`frontend/src/App.tsx:516-547,913-1067` 的实际 Screen 分支；`reservedCenters.ts` 的导航页、中心角色门；`accessPolicy.ts:29-49`、`navVisibility.ts:28-55` 和 `backend/src/auth/pagePermissionMap.ts:567-625` 的当前访问投影。
- 业务 Screen 经过会话认证与路由角色/页面/权限门；旧路径跳转先占用 AuthLoadingPage 并替换历史。权限栏的“任一”是前端路由入口条件，实际读写、敏感字段继续以后端授权为准。`visiblePages=null` 不限页面；非 null 需包含对应页面键，旧键归一详见源码；`/account/me` 没有页面键限制。
- 侧栏仅展示 `released` 导航页（且排除个人账户），`preview`/`reserved` 或子路由即使可直达也不自动出现在侧栏。默认角色模板是新建角色建议，现有角色当前授权/页面集需读实时身份，不能按模板断定。登录后若当前路径不被允许，`App.tsx:549-556` 会改到可访问落点；部分角色访问 `/workbench` 也会按落点规则替换。
- 下表参数如 `:productId` 仅为 URL 模板；未代入、创建或验证任何具体产品、货品、月结或视频。动态段只要求单个非空、非斜杠字符段；`/sales-units/external-codes` 被明确排除。所有者先登记“待定”，须由 App 与业务负责人确认。
- `pages.json` 保留每条的证据路径、访问条件、权限投影映射、Screen 变体、重定向、状态检查和 N/A 理由，便于逐项补充运行证据。

## 源码标记 released（34）

| 路径 / ID | Screen 与静态状态 | 访问条件（任一权限） | 来源/目标 | 证据 / 责任 / 状态 |
|---|---|---|---|---|
| `/assessment/documents`<br>`assessment-documents` | AssessmentCenterPage (`frontend/src/App.tsx:1048`) | `assessment.documents`；assessment.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:44`；owner 待定；evidence-pending |
| `/workbench`<br>`workbench` | CoreDashboardPage (`frontend/src/App.tsx:927`) | `workbench.workbench`；dashboard.view | `/`、`/dashboard` → 非重定向源（N/A） | `frontend/src/app/routes.ts:50`；owner 待定；evidence-pending |
| `/profit`<br>`profit-dashboard` | ProfitDashboardPage (`frontend/src/App.tsx:975`)；futureWriteApis 门 | `workbench.profit-dashboard`；profit.view | `/profit-dashboard` → 非重定向源（N/A） | `frontend/src/app/routes.ts:52`；owner 待定；evidence-pending |
| `/performance`<br>`performance` | PerformanceCommissionPage (`frontend/src/App.tsx:1021`)；futureWriteApis 门；关闭能力时 FutureWriteUnavailablePage | `workbench.performance`；performance.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:54`；owner 待定；evidence-pending |
| `/products`<br>`products` | ProductListPage (`frontend/src/App.tsx:931`) | `product.products`；product.view；角色 product_manager, supply_chain, system_admin | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:68`；owner 待定；evidence-pending |
| `/goods`<br>`goods` | SkuChannelPage (`frontend/src/App.tsx:935`) | `goods.sales-units`；salesUnit.view | `/sales-units` → 非重定向源（N/A） | `frontend/src/app/routes.ts:74`；owner 待定；evidence-pending |
| `/sales/volume`<br>`outbound-dashboard` | OutboundDashboardPage (`frontend/src/App.tsx:999`) | `sales.sales-volume`；outbound.view, inventory.view, inventory.manage, salesData.view, sales.view | `/sales-dashboard`、`/sales/dashboard`、`/sales/data-import/outbound`、`/inventory/outbound/dashboard`、`/inventory/outbound/import`、`/inventory/outbound/shop-sku`、`/inventory/outbound/sku`、`/inventory/outbound/product` → 非重定向源（N/A） | `frontend/src/app/routes.ts:83`；owner 待定；evidence-pending |
| `/sales/reconciliation`<br>`sales-reconciliation` | SalesReconciliationPage (`frontend/src/App.tsx:947`) | `sales.sales-reconciliation`；reconciliation.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:84`；owner 待定；evidence-pending |
| `/sales/volume/mappings`<br>`outbound-mappings` | OutboundMappingsPage (`frontend/src/App.tsx:995`) | `sales.sales-volume`；outbound.view, inventory.view, inventory.manage, salesData.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:85`；owner 待定；evidence-pending |
| `/sales/volume/import/conflicts`<br>`outbound-import-conflicts` | OutboundImportConflictPage (`frontend/src/App.tsx:991`) | `sales.sales-volume`；outbound.view, inventory.manage, salesData.view | `/sales/data-import/outbound/conflicts`、`/inventory/outbound/import/conflicts` → 非重定向源（N/A） | `frontend/src/app/routes.ts:86`；owner 待定；evidence-pending |
| `/sales/exceptions`<br>`sales-exceptions` | SalesExceptionPage (`frontend/src/App.tsx:943`)；futureWriteApis 门 | `sales.sales-exceptions`；salesData.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:88`；owner 待定；evidence-pending |
| `/sales/refunds`<br>`sales-refunds` | RefundWorkbenchPage (`frontend/src/App.tsx:951`)；futureWriteApis 门 | `sales.sales-refunds`；salesData.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:89`；owner 待定；evidence-pending |
| `/sales/monthly-stats`<br>`sales-monthly-stats` | SalesMonthlyStatsPage (`frontend/src/App.tsx:959`) | `sales.sales-monthly-stats`；salesMonthlyStats.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:90`；owner 待定；evidence-pending |
| `/sales/monthly-stats/import`<br>`sales-monthly-stats-import` | SalesMonthlyStatsImportPage (`frontend/src/App.tsx:963`) | `sales.sales-monthly-stats`；salesMonthlyStats.manage | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:91`；owner 待定；evidence-pending |
| `/sales/shops`<br>`sales-shops` | PlatformBrandPage (`frontend/src/App.tsx:1044`)；futureWriteApis 门 | `sales.sales-shops`；sales.view, platformShop.manage, inventory.view, inventory.manage | `/settings/platform-brands` → 非重定向源（N/A） | `frontend/src/app/routes.ts:92`；owner 待定；evidence-pending |
| `/sales/attribution`<br>`sales-attribution` | SalesAttributionPage (`frontend/src/App.tsx:955`) | `sales.sales-attribution`；sales.attribution.view | `/sales-owner-rules`、`/sales/owner-rules` → 非重定向源（N/A） | `frontend/src/app/routes.ts:93`；owner 待定；evidence-pending |
| `/sales/quotes`<br>`sales-quotes` | ChannelQuotePage (`frontend/src/App.tsx:967`)；futureWriteApis 门 | `sales.sales-quotes`；quote.view | `/channel-quotes` → 非重定向源（N/A） | `frontend/src/app/routes.ts:94`；owner 待定；evidence-pending |
| `/sales/quotes/calendar`<br>`price-calendar` | PriceCalendarPage (`frontend/src/App.tsx:971`) | `sales.sales-quotes`；quote.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:95`；owner 待定；evidence-pending |
| `/inventory`<br>`inventory` | SupplyChainPage (`frontend/src/App.tsx:987`) | `inventory.inventory`；inventory.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:113`；owner 待定；evidence-pending |
| `/content`<br>`content-overview` | ContentManagementPage (`frontend/src/App.tsx:1003`) | `content.content-overview`；content.view | `/content/groups`、`/content/roi` → 非重定向源（N/A） | `frontend/src/app/routes.ts:132`；owner 待定；evidence-pending |
| `/content/products`<br>`content-products` | ContentManagementPage (`frontend/src/App.tsx:1003`) | `content.content-products`；content.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:133`；owner 待定；evidence-pending |
| `/content/videos`<br>`content-videos` | ContentManagementPage (`frontend/src/App.tsx:1003`) | `content.content-videos`；content.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:134`；owner 待定；evidence-pending |
| `/content/accounts`<br>`content-accounts` | ContentManagementPage (`frontend/src/App.tsx:1003`) | `content.content-accounts`；content.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:135`；owner 待定；evidence-pending |
| `/content/imports`<br>`content-imports` | ContentManagementPage (`frontend/src/App.tsx:1003`) | `content.content-imports`；content.view | `/content/sources` → 非重定向源（N/A） | `frontend/src/app/routes.ts:136`；owner 待定；evidence-pending |
| `/integration/feishu`<br>`integration-feishu` | FeishuIntegrationPage (`frontend/src/App.tsx:1049`) | `integration.feishu`；integration.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:148`；owner 待定；evidence-pending |
| `/integration/ai-analysis`<br>`integration-ai-analysis` | ApiKeysPage (`frontend/src/App.tsx:1055`) | `integration.ai-data-analysis`；api.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:150`；owner 待定；evidence-pending |
| `/integration/external-api`<br>`integration-external-api` | ApiKeysPage (`frontend/src/App.tsx:1055`) | `integration.external-api`；api.view | `/data-integration/api-keys`、`/integration/api-keys` → 非重定向源（N/A） | `frontend/src/app/routes.ts:151`；owner 待定；evidence-pending |
| `/account/me`<br>`my-account` | MyAccountPage (`frontend/src/App.tsx:1032`) | `system.my-account`；无路由权限字段 | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:164`；owner 待定；evidence-pending |
| `/system/users`<br>`system-users` | UserListPage (`frontend/src/App.tsx:1036`) | `system.users`；system.view | `/account/users` → 非重定向源（N/A） | `frontend/src/app/routes.ts:165`；owner 待定；evidence-pending |
| `/system/roles`<br>`system-roles` | RoleManagementPage (`frontend/src/App.tsx:1028`) | `system.system-roles`；system.view | `/system/users-roles` → 非重定向源（N/A） | `frontend/src/app/routes.ts:166`；owner 待定；evidence-pending |
| `/system/audit-logs`<br>`system-audit-logs` | SystemAuditLogsPage (`frontend/src/App.tsx:1040`) | `system.system-audit-logs`；audit.view；角色 system_admin | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:167`；owner 待定；evidence-pending |
| `/products/:productId`<br>`product-detail` | ProductDetailPage (`frontend/src/App.tsx:979`) | `product.products`；product.view；角色 product_manager, supply_chain, system_admin | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:210`；owner 待定；evidence-pending |
| `/sales-units/:salesUnitId`<br>`sales-unit-detail` | SkuChannelPage (`frontend/src/App.tsx:983`) | `goods.sales-units`；salesUnit.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:225`；owner 待定；evidence-pending |
| `/content/videos/:videoId`<br>`content-video-detail` | ContentManagementPage (`frontend/src/App.tsx:1003`) | `content.content-videos`；content.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:253`；owner 待定；evidence-pending |

## 源码标记 preview（3）

| 路径 / ID | Screen 与静态状态 | 访问条件（任一权限） | 来源/目标 | 证据 / 责任 / 状态 |
|---|---|---|---|---|
| `/sales/data-import`<br>`sales-data-import` | SalesDataImportPage (`frontend/src/App.tsx:939`)；futureWriteApis 门 | `sales.sales-data-import`；salesData.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:87`；owner 待定；evidence-pending |
| `/integration/import-templates`<br>`integration-import-templates` | DataImportSettingsPage (`frontend/src/App.tsx:1059`) | `integration.integration-import-templates`；api.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:152`；owner 待定；evidence-pending |
| `/month-close/:settlementMonth`<br>`month-close-workspace` | MonthClosePage (`frontend/src/App.tsx:1014`)；futureWriteApis 门；关闭能力时 FutureWriteUnavailablePage | `month-close.month-close`；monthClose.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:239`；owner 待定；evidence-pending |

## 源码标记 reserved（12）

| 路径 / ID | Screen 与静态状态 | 访问条件（任一权限） | 来源/目标 | 证据 / 责任 / 状态 |
|---|---|---|---|---|
| `/workbench/alerts`<br>`workbench-alerts` | PlaceholderPage (`frontend/src/App.tsx:1063`)；占位，无业务数据/草稿（N/A） | `workbench.workbench-alerts`；dashboard.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:51`；owner 待定；evidence-pending |
| `/profit/expenses`<br>`profit-expenses` | PlaceholderPage (`frontend/src/App.tsx:1063`)；占位，无业务数据/草稿（N/A） | `workbench.profit-expenses`；profit.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:53`；owner 待定；evidence-pending |
| `/performance/attribution`<br>`performance-attribution` | PlaceholderPage (`frontend/src/App.tsx:1063`)；占位，无业务数据/草稿（N/A） | `workbench.performance-attribution`；performance.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:55`；owner 待定；evidence-pending |
| `/performance/commission-plans`<br>`performance-commission-plans` | PlaceholderPage (`frontend/src/App.tsx:1063`)；占位，无业务数据/草稿（N/A） | `workbench.performance-commission-plans`；performance.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:56`；owner 待定；evidence-pending |
| `/performance/settlements`<br>`performance-settlements` | PlaceholderPage (`frontend/src/App.tsx:1063`)；占位，无业务数据/草稿（N/A） | `workbench.performance-settlements`；performance.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:57`；owner 待定；evidence-pending |
| `/sales-units`<br>`sales-units` | AuthLoadingPage→/goods (`frontend/src/App.tsx:649-659,842-844`)；**同路径 redirect 优先** | `goods.sales-units`；salesUnit.view | 无旧路径来源（N/A） → `/goods` | `frontend/src/app/routes.ts:75`；owner 待定；evidence-pending |
| `/sources/attribution`<br>`sources-attribution` | PlaceholderPage (`frontend/src/App.tsx:1063`)；占位，无业务数据/草稿（N/A） | `sales.sources-attribution`；performance.view, sales.view, customer.view；角色 sales, marketing_manager, sales_assistant, supervisor, system_admin | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:96`；owner 待定；evidence-pending |
| `/sources/business-source`<br>`sources-business-source` | PlaceholderPage (`frontend/src/App.tsx:1063`)；占位，无业务数据/草稿（N/A） | `sales.sources-business-source`；performance.view, sales.view, customer.view；角色 sales, marketing_manager, sales_assistant, supervisor, system_admin | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:97`；owner 待定；evidence-pending |
| `/month-close`<br>`month-close` | MonthClosePage (`frontend/src/App.tsx:1014`)；futureWriteApis 门；关闭能力时 FutureWriteUnavailablePage | `month-close.month-close`；monthClose.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:126`；owner 待定；evidence-pending |
| `/integration/connectors`<br>`integration-connectors` | PausedIntegrationPage (`frontend/src/App.tsx:1051`)；暂停接入页，当前业务查询 N/A | `integration.integration-connectors`；integration.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:149`；owner 待定；evidence-pending |
| `/integration/export-logs`<br>`integration-export-logs` | PlaceholderPage (`frontend/src/App.tsx:1063`)；占位，无业务数据/草稿（N/A） | `integration.integration-export-logs`；api.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:153`；owner 待定；evidence-pending |
| `/system/backups`<br>`system-backups` | PlaceholderPage (`frontend/src/App.tsx:1063`)；占位，无业务数据/草稿（N/A） | `system.system-backups`；system.view | 无旧路径来源（N/A） → 非重定向源（N/A） | `frontend/src/app/routes.ts:168`；owner 待定；evidence-pending |

## 重定向（25）

旧路径只执行 `replaceAppHistory`，不形成独立业务页面；源 URL 的 query/hash 在 `App.tsx:656-658` 合并到目标后由目标页再做访问判定。每项业务数据、草稿与选择状态 N/A，原因是源路径只负责跳转；保留参数的实际业务效果仍待验证。

| 来源 | 目标 | 声明证据 |
|---|---|---|
| `/` | `/workbench` | `frontend/src/app/routes.ts:60` |
| `/dashboard` | `/workbench` | `frontend/src/app/routes.ts:61` |
| `/profit-dashboard` | `/profit` | `frontend/src/app/routes.ts:62` |
| `/sales-units` | `/goods` | `frontend/src/app/routes.ts:77` |
| `/sales-dashboard` | `/sales/volume?view=overview` | `frontend/src/app/routes.ts:100` |
| `/sales/dashboard` | `/sales/volume?view=overview` | `frontend/src/app/routes.ts:101` |
| `/sales-owner-rules` | `/sales/attribution` | `frontend/src/app/routes.ts:102` |
| `/sales/owner-rules` | `/sales/attribution` | `frontend/src/app/routes.ts:103` |
| `/channel-quotes` | `/sales/quotes` | `frontend/src/app/routes.ts:104` |
| `/settings/platform-brands` | `/sales/shops` | `frontend/src/app/routes.ts:105` |
| `/sales/data-import/outbound` | `/sales/volume?import=1` | `frontend/src/app/routes.ts:106` |
| `/sales/data-import/outbound/conflicts` | `/sales/volume/import/conflicts` | `frontend/src/app/routes.ts:107` |
| `/inventory/outbound/dashboard` | `/sales/volume` | `frontend/src/app/routes.ts:115` |
| `/inventory/outbound/import` | `/sales/volume?import=1` | `frontend/src/app/routes.ts:116` |
| `/inventory/outbound/import/conflicts` | `/sales/volume/import/conflicts` | `frontend/src/app/routes.ts:117` |
| `/inventory/outbound/shop-sku` | `/sales/volume?tab=shop-sku` | `frontend/src/app/routes.ts:118` |
| `/inventory/outbound/sku` | `/sales/volume?tab=sku` | `frontend/src/app/routes.ts:119` |
| `/inventory/outbound/product` | `/sales/volume?tab=product` | `frontend/src/app/routes.ts:120` |
| `/content/groups` | `/content` | `frontend/src/app/routes.ts:139` |
| `/content/roi` | `/content` | `frontend/src/app/routes.ts:140` |
| `/content/sources` | `/content/imports` | `frontend/src/app/routes.ts:141` |
| `/data-integration/api-keys` | `/integration/external-api` | `frontend/src/app/routes.ts:156` |
| `/integration/api-keys` | `/integration/external-api` | `frontend/src/app/routes.ts:157` |
| `/account/users` | `/system/users` | `frontend/src/app/routes.ts:171` |
| `/system/users-roles` | `/system/roles` | `frontend/src/app/routes.ts:172` |

## 需补的证据

- 每条非占位 Screen 的加载、成功空、失败、刷新、返回、失效实体、权限和会话状态均需隔离本地环境验证；若实测证明某功能不存在，再在 `pages.json` 将对应项改为 N/A 并附理由。
- `futureWriteApis` 能力为 `loading/error/ready(false/true)`；上述九条相关路由先出现加载或错误替代页。月结及业绩在 `false` 时只读提示页；其余相关 Screen 收到布尔值。当前环境的能力值未知。
- 还未核对实际数据库现存角色、用户 `visiblePages`、线上部署版本、生产服务行为，故不能把源码 `released` 写成“已上线”。动态模板也没有实体样例。
- 本表为纯文档静态目录，未启动服务、未写数据库、未跑全门禁；根任务负责运行环境与业务旅程。
