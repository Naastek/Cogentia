# 功能状态与证据

本表按源码基线 `66a04820b9611f8adbde3b6f498b8d2528328b39` 整理（2026-10-09），用于维护当前说明。后续集成须随代码更新；进行中的其他分支不自动计入。这里的“已实现”指代码与测试存在，“已验证”须有同版本通过记录和必要真实旅程证据，“已上线”须有目标环境 release.json、实际组件身份及线上行为核验。本表描述整合候选的源码范围；测试、业务验收与线上部署分别记录，不能由此表推断已经完成。

页面声明以[路由](../frontend/src/app/routes.ts)为准；可见性另受角色 `visiblePages`、角色门和[后端权限投影](../backend/src/auth/pagePermissionMap.ts)限制。`released` 不替代上线证据。下表的测试链接是回归入口，不是本次通过证明。

| 模块 | 当前实现及声明 | 证据与仍需区分的边界 |
|---|---|---|
| 工作台、利润、业绩 | 读取页面为 released；利润由业务数据派生 | [利润 API 测试](../backend/tests/profit-resource-api.test.ts)；正式财务口径与未来写接口开放仍受业务验收、后端开关约束 |
| 产品、货品 | released；产品管理成本/价格/单位，货品维护正式编号和组成 | [领域说明](../README.md#产品与货品领域)、[后端组合](../backend/src/app.ts)；产品页面限产品经理、供应链、系统管理员且仍须有效权限，默认归档与引用检查保持 |
| 销售出库、对账、异常、退款、归属、店铺、报价 | 工作流页面 released；独立销售数据导入为 preview | [出库 MCP 回归](../backend/tests/mcp-outbound.test.ts)、[开发规程](development-standards.md#仓库店铺历史归属纠正)；后端写权限和校验逐接口判断，历史月结状态不再限制写入；历史来源调整可在异常中心显式应用或忽略（需 `salesException.manage` 与写能力开关）；全仓覆盖仍未核验，无记录不等于零出库 |
| 销售月度统计与商务审批 | 月统页面 released；审批嵌入该页，支持本人草稿、归档、附件和飞书已有流程 | [业务说明](sales-approval.md)、[月统测试](../backend/tests/sales-monthly-stats.test.ts)、[审批测试](../backend/tests/sales-approval.test.ts)；模拟 Adapter 通过不能代替真实飞书应用授权和实例回执 |
| 库存、供应链 | `/inventory` released；飞书供应链台账有独立版本、效期及生产建议 | [供应链说明](supply-chain.md)、[路由测试](../backend/tests/supply-chain-routes.test.ts)；旧库存快照/MCP 不自动切换为新台账，生产建议不自动下单，真实来源权限待逐环境核验 |
| 内容管理 | 总览、产品、视频、账号、导入及视频详情 released | [内容说明](content-management.md)、[导入测试](../backend/tests/content-imports.test.ts)；导入事实与视频每日快照并存，不能混算；通用平台自动同步未接入 |
| 考核与飞书 | 文档页面及飞书配置 released；来源读取、账号范围、快照、归档打印与调度已有实现 | [考核说明](assessment-center.md)、[考核测试](../backend/tests/assessment-center.test.ts)；可选汇总/周期来源修复 `66a0482` 已进入本表基线；未填分数与零分区分、月份隔离同步和历史归档保护保留。全员查看权限与本人绑定是不同授权路径，部署不能代替人员匹配 |
| AI 与外部接口 | AI 分析、外部接口页面 released；MCP 读取与个人凭证管理已有实现 | [MCP 契约](api/mcp.md)、[凭证测试](../backend/tests/integration-api-keys.test.ts)；旧外部 HTTP 读取已返回 410，AI/真实客户端连通性需实际账号核验，API Key 有本人专用读取边界 |
| 账户、用户、角色、审计 | released；鉴权、页面权限投影、字段脱敏与审计后端执行 | [角色说明](roles-and-permissions.md)、[权限测试](../backend/tests/page-permission-map.test.ts)、[认证测试](../backend/tests/auth.test.ts)；新增岗位模板不覆盖既有角色，UI 可见不等于写权限 |
| 月结与保留入口 | `/month-close` reserved，动态月份工作区 preview；导入模板 preview；通用平台连接、导出日志、系统备份等 reserved | [路由](../frontend/src/app/routes.ts)与 [HTTP 组合](../backend/src/app.ts)；保留月结历史和快照 GET、预检；预检返回覆盖核验状态与 warnings，不再把 `canClose` 等同于覆盖完整；创建/锁月操作已移除，后台读取/试算能力不代表页面正式开放 |
| 发布与运维 | 精确 SHA、选择性组件发布、备份校验与独立核验已有实现 | [发布规程](component-releases.md)、[发布测试](../scripts/release-deploy.test.mjs)、[运维源码边界](shared-maintenance-tools.md)；数据库瘦身仍为只读审计，压缩原型不构成实施批准；2026-10-09 只读比对确认备份日期修复尚未安装到生产，应用发布不自动安装运维脚本 |

本轮纠正 README/CLAUDE 对月结、API Key 和审批的旧描述，补齐本地数据库及验收入口限制，并将流程、空间和恢复规则归回其唯一文档入口。真实平台接入、线上组件 SHA、主机脚本安装与全仓应到覆盖按独立证据核验；未批准的压缩原型保留在原分支，不计入整合候选；历史报告与计划保留原有时间语境。
