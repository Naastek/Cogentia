# 月度考核归档受阻提示验收

2026-11-07，在真实 Chromium、当前分支前端、真实后端与本地 PostgreSQL 联动下验收。未使用 API 拦截或伪造登录状态，未连接生产或真实飞书。

## 页面效果

正文上方只保留归档状态和工具栏入口，原因按需打开，不占用文档阅读空间。

![桌面页面](page.png)

原因窗口按指标分行，同一指标合并“尚未评分、缺少加权分”，保留总分缺失原因、补充资料指引和飞书来源链接。

![原因清单](reasons.png)

手机宽度下清单完整，无横向溢出。

![手机原因清单](mobile.png)

## 验证结果

- 桌面 1568 × 900、手机 390 × 844：入口可用、列表可读，无页面横向溢出；手机窗口宽度为 366px。
- 2026-10 合成考核：21 条原始原因呈现为 11 行，其中 10 个指标各归并 2 项缺失原因，总分原因单列。
- 点击打开、关闭按钮、Esc 关闭、再次打开均正常；Esc 关闭后焦点返回入口。
- 刷新页面自动恢复正式登录会话并读取考核，无需填写账号密码。
- 切换到 2026-09 完整考核后，受阻入口消失，没有遗留原因窗口。
- 来源链接保持后端提供的地址；示例链接为合成来源，未访问外部飞书。
- 本次未发现需要进一步修改实现的问题，归档规则与权限未改动。

## 环境与复现

验收时地址：`http://127.0.0.1:5196/assessment/documents`。本任务临时前后端验收后已停止，该地址不是线上地址。

复用 `cogentia-local-postgres-1`，新增隔离数据库 `cogentia-assessment-local`；保留数据库和“本地验收·员工A/B”2026-09、2026-10 示例。未修改其他本地业务库。

本机私有环境保存在 `/tmp/assessment-verification.env`，角色预览清单保存在 `/tmp/cogentia-assessment-preview.json`，不入库、不输出口令。可在本仓库根目录分别启动：

```bash
source /tmp/assessment-verification.env
CORS_ORIGIN=http://127.0.0.1:5196 backend/node_modules/.bin/tsx backend/src/server.ts
```

```bash
COGENTIA_LOCAL_PREVIEW_CONFIG=/tmp/cogentia-assessment-preview.json npm run dev --prefix frontend -- --port 5196
```

打开验收地址即以本地考核管理员登录。合成数据来自仓库既有的、显式启用的 `backend/scripts/seed-local-assessment-fixture.ts`。不需要重跑 fixture 即可查看保留的示例。
