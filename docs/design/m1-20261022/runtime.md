# M1 本地运行、证据与资源

2026-10-22。生产代码基线为主工作区 `main` / `b047b5a8a87fddeebf8d93378881568b3110086a`。本轮只改文档；验收辅助脚本、日志、截图和合成工作簿位于忽略的 `output/` 或本任务私有临时目录。未改生产代码、依赖声明、锁定版本和正式数据；收尾追加授权仅限指定文档的本地提交，不推送、不部署。

## 环境与隔离

M0 当时没有 Docker daemon、5432 无监听；本轮执行 `colima start default --activate=false` 后恢复 Docker 29.2.1。沙箱内首次启动因写配置被拒；按用户已授权的本地环境动作取得执行放行后成功。没有切换全局 Docker context。

Colima 启动自动恢复了一批既有容器。旧 `cogentia-local` backend/frontend 的版本为 `local-vitest411-validation`，不满足本次代码版本要求，因此未复用、未写入、未停止这些服务。既有 PostgreSQL 与共享 Colima 保留；它们不属于本任务可清理的资源。

用户已确认 C08：环境身份为 `cogentia-local`，本任务独立容器内物理数据库名为 `cogentia-reconciliation-local`，沿用现有对账与角色预览 fixture 安全断言。没有绕过另一出库任务 fixture 的库名检查。

| 项目 | 本次值与证据 |
|---|---|
| 任务 owner | `01a162c2-6134-7882-89f3-8f2cf6f759ff` |
| PostgreSQL | `postgres:17-alpine`；容器 `cogentia-ds-m1-01a162c2-postgres`；数据卷 `cogentia-ds-m1-01a162c2-data`；仅回环端口 `32769` |
| API 验收时地址 | `http://127.0.0.1:52463`；直接加载本次源码 `createApp`，临时启动 harness 只负责 listen/close，未改认证、授权或业务处理 |
| 前端验收时地址 | `http://127.0.0.1:52464`；当前源码 Vite、开发专用本地角色预览、真实 API |
| 配置边界 | 独立本地强随机秘密；清理继承环境；`COMPOSE_PROJECT_NAME=cogentia-local`、`ENABLE_FUTURE_WRITE_APIS=true`，外部集成写关闭；仅本地合成数据 |
| 健康 | 本任务PostgreSQL `pg_isready`接受连接（容器未配置Docker HEALTHCHECK，不写成Docker healthy）；API `/health` 200、ready/development；`/health/local-preview` 与角色预览会话可用；前端 200。原始结果位于证据目录，最终停服状态另见清理记录 |
| 浏览器 | Chromium `151.0.7922.34`，Playwright 使用项目现有安装，无新增浏览器依赖；zh-CN、Asia/Shanghai；主采样 1440×900，窄屏 390×844 |
| 登陆 | 通过正式登录 API；管理员首次直达 `/products`、刷新、关闭标签后重开均直接显示产品资料面板；凭据只在私有临时文件和进程内存，不写进文档/证据 |

角色预览整页重新打开会自动使用默认管理员。受限角色检查必须逐步确认当前角色：本轮通过预览 UI 切换到只读角色后，在同一 SPA 会话触发路由，逐页记录角色与拒绝界面。首次误用 `goto` 的采样已标为 `t06-attempt-role-reset.json`，**不能作为只读权限证据**；有效证据为 `t06-readonly.json`。浏览器刷新默认管理员是本地验收入口行为，不可误认为生产角色持久化或授权测试通过。

## 合成数据与检查路径

| 样例 | 标识与用途 | 验收时路径 |
|---|---|---|
| 月度出库对账 | 官方显式本地 fixture，2026-09、35 行；`SHOP-LOCAL-RECONCILIATION`；`ORDER-016`、`ORDER-035` 等初始等待平台订单异常；ORDER-035已在T01修复并回读归零 | `/sales/exceptions`、`/sales/reconciliation` |
| 青柠植物饮 | `P-8C5DCE60`，编码 `M1-LOCAL-20261022-LIME`；合成产品资料和成本/价格版本；成本录入验证使用 1.235 与 1.25 | `/products/P-8C5DCE60`；产品列表“测算成本”“价格体系” |
| 莓果植物饮 | `P-F5B60D93`，编码 `M1-LOCAL-20261022-BERRY`；第二行/版本/多产品试算 | `/products/P-F5B60D93` |
| 两家日历店铺 | `M1-LOCAL-SELF-20261022`、`M1-LOCAL-DEALER-20261022`；跨店草稿、保存和真实版本冲突 | `/sales/quotes/calendar` |
| 出库工作簿 | `m1-local-outbound-20261022.xlsx`、`-blocked.xlsx`、`-corrected.xlsx`；仅合成货品、订单与金额；仓库 `WH-HN-CZ` / 模板 `IT-OUTBOUND-JINGFA-V2` | `/sales/volume?import=1`；结果批次见 `outbound/` |
| 角色 | 现有官方预览脚本准备 11 个角色；本轮实际主验收管理员和只读角色，其余存在不等于已验收 | 顶部“验收角色” |

产品、成本/价格、店铺与额外导入均经正式受权 HTTP API 创建。原始 fixture 由现有显式、默认关闭的本地脚本建立。没有扩大普通启动 seed，也没有执行强制另一物理库的 `seed-local-outbound-tasks-fixture.ts`。

## 证据索引

本地证据根：`output/design-system-m1-20261022/`。这些是本轮忽略的运行产物，不能因不在 Git diff 中而称“没有执行”；也不能当成线上证明。

- `A-contract.diff`：A 的逐行差异；`A-architecture.log`、`A-ui-contract.log`：505/0 与 424/1 通过。
- `runtime-resources.json`、`runtime-existing-containers.jsonl`：归属与服务盘点；启动/fixture 日志记录实际环境尝试。
- `fixtures-api.json`：正式 API 样例及版本回读；无密码和 token。
- `browser/login-lifecycle.json`、`initial-products.*`：首次、刷新、重开；`browser/t01-*`、`t02-*`、`t05-*`、`t06-*`：根任务采样；`network*.json` 只保留请求路径、方法、状态，不保留鉴权头。
- `calendar/RESULTS.md` 与对应 JSON/PNG：T04 逐步结果、真实 409、乱序与权限证据。
- `outbound/`：T03 真正文件、检查、确认、冲突、恢复与故障观察。
- `sales-exceptions/`：T01 来源修复及错误/乱序补充。
- [基线结果与缺口](results.md)：每条任务的控件、动效、完整任务实测边界；缺陷不在本轮擅自修复。

## 全门禁

第一次 M1 `DOCKER_CONTEXT=colima bash scripts/check-all.sh` 已完整执行，`output/verification/2026-10-22T09-16-00.452Z-17810/timings.json`：**42 阶段，39 通过，3 失败，退出 1，642.3 秒**。通过包含架构/UI、前后端 typecheck/test/build/lint、浏览器金丝雀、check-all 自测、release-verify 等。后端测试 616.2 秒完成，不再是 M0 的 Docker 环境失败。

失败仅为 `root-audit`、`frontend-audit`、`backend-audit`，分别为根 2 高、前端 1 高 2 中、后端 2 高 3 中。门禁按既有锁文件重建本地 node_modules，没有升级版本、放宽校验或改测试。依赖 0 漏洞门槛未达到，不能称全绿或具备发布资格。

首轮执行期间文档目录仍在修订，脚本还报告输入变化，未保存通过收据。此前基线文档冻结后已复跑：**39 执行阶段，36 通过，3 失败，退出 1，636.7 秒**，详见 `output/design-system-m1-20261022/final-check-all.json`（本地忽略产物，不随仓库分发）及其引用的原始日志。首轮 42 阶段包含根目录、前端、后端的 3 个安装阶段；复跑时这 3 处安装按内容复用，不计入 39 个执行阶段，因此两轮的执行阶段数量口径不同。复跑仍仅 `root-audit`、`frontend-audit`、`backend-audit` 失败，不使用前次局部绿代替最终结果。生产代码与依赖未变化。

本次 docs-only 提交前再次执行 `DOCKER_CONTEXT=colima bash scripts/check-all.sh`：**39 执行阶段，36 通过，3 失败，退出 1；另 3 处安装按内容复用**。三项失败仍为 `root-audit`、`frontend-audit`、`backend-audit`，属于既有依赖审计债；无代码或依赖改动，不能称全绿。该次运行覆盖当前提交字节：提交范围在运行前冻结，运行前后完整源码指纹与文档文件指纹一致，提交后再核对提交内文件字节；运行后未修改提交内容。统计、耗时、原始日志路径、运行前后指纹和提交后核对结果记于 `output/design-system-m1-20261022/docs-commit-check-all.json`（本地忽略产物，不随仓库分发）。这是真实失败结果及内容一致性记录，不是通过收据；`--verify-sha` 的通过条件与发布资格仍未满足。M1 未完成，B01–B07 与未覆盖状态保持登记。

## 清理与复现

默认停止本任务启动的 API、Vite、独立浏览器及 PostgreSQL 容器；保留独立数据卷、合成样例、私有预览配置与备份。共享 Colima 与自动恢复的旧服务保持运行。具体 PID、端口、容器状态、备份校验与时间写入 `output/design-system-m1-20261022/cleanup.json`，未有该记录前不得宣称清理完成。

以上 URL 是**验收时地址**，停服后不可访问。本机复现时先确认端口无冲突，再启动共享 VM（若尚未运行）及本任务容器，两个终端分别执行下列现存私有启动器；它读取本任务配置，不在命令行暴露秘密。若私有临时目录已过期，不能用文档猜测秘密，应重新执行官方本地 fixture/预览账号准备流程。

```bash
docker --context colima start cogentia-ds-m1-01a162c2-postgres
node /private/tmp/cogentia-ds-m1-01a162c2/run.mjs backend
# 另一终端
node /private/tmp/cogentia-ds-m1-01a162c2/run.mjs frontend
```

前端重开 `http://127.0.0.1:52464/products` 自动走正式预览登录。备份恢复属于另一项需要显式确认的操作，本记录不执行恢复或删除数据。
