# 考核中心与飞书集成

考核中心负责将飞书多维表格中的已有数据整理成按员工、按月查看的考核文档。评分、公式和业务数据维护仍在飞书完成。Cogentia 不提供在线打分，也不会回写飞书。

## 入口与权限

- 考核中心 → 月度考核文档：`/assessment/documents`。
- 集成中心 → 飞书集成：`/integration/feishu`。
- `assessment.view`：只看已绑定到本人账号的人员文档。
- `assessment.viewAll`：看全员文档，必须同时有 `assessment.view`。
- `assessment.manage`：维护账号与来源人员的绑定，依赖上述两项权限。
- `assessment.export`：打印可访问且符合归档条件的文档，依赖 `assessment.view`。
- 飞书配置保存需要 `integration.view`、`integration.manage`、`integration.credentials.manage`；立即拉取需要前两项。

新增权限不会覆盖既有角色。首次部署到已有库时，先校验 PostgreSQL custom-format 备份，再预演 `node backend/scripts/grant-assessment-roles.mjs`；确认范围后以 `CONFIRM_ASSESSMENT_PERMISSION_GRANT=YES`、`VERIFIED_POSTGRES_BACKUP` 和 `--apply` 执行。该脚本只为 `system_admin` 追加考核与飞书配置权限和相应页面，保留其他角色。管理员随后在角色页面明确授权 HR、员工角色，并绑定账号；不按姓名自动匹配账号。

## 首次配置飞书

1. 在飞书开放平台创建企业自建应用，获取 App ID / App Secret，并按企业流程发布应用版本。
2. 为应用申请多维表格只读访问能力，覆盖数据表、字段与记录读取；Wiki 地址还需知识库节点读取能力。可按飞书后台提供的 `bitable:app:readonly` / `wiki:wiki:readonly` 权限说明配置，不申请数据写入权限。
3. 在目标多维表格与知识空间中给应用相应读取权限。拿到应用凭据不代表已取得文档访问权。
4. 部署环境设置 `ENABLE_INTEGRATION_WRITES=true`，并安全配置随机 32 字节 `INTEGRATION_CREDENTIALS_KEY`（64位十六进制或43位base64url）。生产启动拒绝缺少有效密钥；App Secret 在库中 AES-256-GCM 加密，接口不回显。
5. 在飞书集成页面填写应用身份、Wiki/Base 地址，以及人员配置、月度绩效周期、月度汇总的数据表 ID。
6. 为每位员工配置人员记录 ID 与个人明细表 ID。月度汇总优先使用“人员 / 人员配置 / 员工”关联字段；旧表可显式配置汇总记录 ID用于预览，但正式归档还需该汇总记录具有一致的人员关联或员工编号。周期表按员工编号关联，不能冲突。
7. 保存后点击“立即拉取”。只有完整读取与校验成功后才显示同步成功。同步完成后，在考核中心为员工账号绑定来源人员。

每日自动拉取：后端每分钟检查一次是否到期，距上次尝试满24小时才发起自动拉取；服务重启后仍从数据库读取上次尝试时间。手动拉取可随时执行，并更新下一次自动拉取的基准。关闭自动拉取会暂停同步；现有成功文档保留。应用服务需要持续运行才能执行计划。

## 来源字段与文档口径

| 来源 | 必要字段 / 用途 |
| --- | --- |
| 人员配置 | 姓名、员工编号、部门、岗位；入职日期可空 |
| 员工明细 | 月份、评价维度、考核项目、目标与评分规则、满分、权重、考核目标、考核结果、数据类计算结果、主管评分、总评价分、加权得分、评分注释 |
| 月度汇总 | 月份、最终加权分数、权重合计；人员关联或员工编号用于核实归属；考核项目数、已评分项目数若存在会参与完整性核验 |
| 绩效周期 | 员工编号、月份或考核月份、业务得分、能力态度得分 |

月份使用 `YYYY-MM`，入职日期按中国时区显示。缺失值与显式0分区分：目标、完成值和未有的逐项得分显示 `/`，人员缺失信息及最终结果留空。

逐项“总分”直接取总评价分；最终加权总分直接取汇总值，不在 Cogentia 重算评分。当前来源的数据类计算结果是完成比例，存在时文档的数据类得分展示该行总评价分，人工评价分显示 `/`。加权分使用来源加权得分。维度权重只汇总展示，不参与重新评分。90分及以上合格。

正式归档要求：人员归属可验证、正权重项目均有总评价分和加权得分、实际项目权重与来源汇总均为100%、最终分数存在，来源提供的项目计数也须一致。系统不将缺分作为0分。

打印正文按业务考核、能力与态度、结果分三段，常规数据每月三页。打印按实际内容高度续页：每页重复月份、员工信息和表头，保留员工确认与公司签字，显示实际“第 N 页 / 共 M 页”。超长规则和注释在行内续行，不截断内容。预览与打印使用相同纸张尺寸和分页结果。流程提示仅在预览界面显示。导出通过受权接口生成自包含 HTML，HR 点击“打开打印页”使用浏览器打印或另存 PDF；没有引入独立 PDF 服务。纸质签字完成状态不在系统中伪造。

## 同步与版本保护

飞书调用固定到官方 API 域名，禁止重定向和任意外部 URL；读取支持分页、超时与响应结构校验。数据库同步租约防止手动与自动任务重叠。配置有 revision 校验，拉取期间配置变化会丢弃旧任务结果。

仅完整成功后事务替换当前快照。错误、空结果和同一来源范围下月份/人员减少保留上次成功数据。配置修改后旧快照仍可预览，但必须成功拉取新配置后才能导出。仅替换凭据、开关或重复保存不视为来源范围变化。明确修改来源范围并重新保存配置后，下一次成功同步可切换范围；旧快照与导出版本仍保留在库中。

相同来源和相同文档模板重复导出复用版本；数据或模板变化创建新版本，既有导出 HTML 不覆盖。页面展示最近导出版本；尚无历史导出文件列表或线上签字流程。

## 本地验收与边界

`backend/scripts/seed-local-assessment-fixture.ts` 默认关闭。要求 `CONFIRM_LOCAL_ASSESSMENT_FIXTURE=YES`、`NODE_ENV=development`、`COMPOSE_PROJECT_NAME=cogentia-local`、`PGHOST=127.0.0.1`、`PGDATABASE=cogentia-assessment-local`，拒绝 DATABASE_URL。指定本地 API_BASE_URL 和私有 `/tmp/` 凭据输出文件。只创建标记为“本地验收”的合成数据，使用正式登录与配置 API，并经相同字段规范化及同步事务入库。其成功快照不代表真实飞书连接。

分页验收额外设置 `LOCAL_ASSESSMENT_PAGINATION_FIXTURE=YES`。此显式开关才会加入 2026-11 的完整归档案例：`DEMO-A` 有 30 项业务考核与 5 项能力与态度，`DEMO-B` 有 1 项业务考核与 5 项能力与态度；两人的来源汇总、绩效周期和 binding 均使用稳定员工编号与显式记录 ID 对应。`DEMO-B` 首项业务规则和评分注释带有开始/结束标记，用于核验超长内容续页。未设置该开关时，fixture 保持原有 `DEMO-A` / `DEMO-B` 的 2026-09 已完成和 2026-10 未完成数据。

本地页面可通过 `COGENTIA_LOCAL_PREVIEW_CONFIG=/tmp/cogentia-assessment-preview.json` 使用既有角色预览入口。凭据文件不进入仓库或静态目录。

当前用户尚无飞书企业应用，因此真实凭据、企业权限和真实定时拉取仍待应用配置后的联调。代码、本地合成验收、提交、部署与真实来源接通需分别报告。

### 本次本地验收复现

本机保留了独立容器 `cogentia-assessment-01a0c92c-postgres` 与数据卷 `cogentia-assessment-01a0c92c-data`，合成员工编号 `DEMO-A` / `DEMO-B`，2026-09 完成评分、2026-10 未完成；不连接真实飞书。验收地址为 `http://127.0.0.1:5178/assessment/documents` 与 `/integration/feishu`，后端健康检查 `http://127.0.0.1:8796/health`。任务结束后默认停服，数据库保留。

在当前机器可用以下方式恢复验收环境（两个应用命令分别在独立终端运行）：

```bash
/opt/homebrew/Cellar/docker/29.8.0/bin/docker start cogentia-assessment-01a0c92c-postgres
# 项目根目录，终端一；私有环境文件包含本地合成凭据，不应提交或分享。
source /tmp/cogentia-assessment-local.env
npm --prefix backend run dev
# 项目根目录，终端二。
COGENTIA_LOCAL_PREVIEW_CONFIG=/tmp/cogentia-assessment-preview.json npm --prefix frontend run dev -- --host 127.0.0.1 --port 5178 --strictPort
```
