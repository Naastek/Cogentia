# M2 批次 1a：窗口验收通过，已集成主工作区

更新时间：2026-10-23（Asia/Shanghai）。候选基线：`9604b93bf1373483172a535ade96067c09a150fa`。本节是当前状态；后文保留 2026-10-22 的失败、中止和回退记录。

**同一冻结候选已完成一次完整窗口门禁、两轮零容差截图/样式比较，以及隔离副本上的真实登录和 T02/T05 保存回读。全新上下文独立评审未发现阻断，13 个冻结候选文件已集成主工作区；集成后 Token 校验、21 项脚本回归、4 文件 167 项前端聚焦测试及 diff 检查全部通过，独立 worktree 已归档清理。** 未改依赖、生产业务逻辑或 B01–B07，未推送、未部署。

## 本轮授权与冻结版本

- 三个测试文件已独立提交：`7303b04623240ea696708421a35c7defbb54808b`，`test(frontend): stabilize lazy-routing, role menu and audit-log pagination waits`。正文保留 15:11/15:21 UTC 两轮仅三项审计失败、无数值弱化说明。
- 两份验收文档已独立提交：`9604b93bf1373483172a535ade96067c09a150fa`，`docs(design-system): record baseline fixes and pending M2 revalidation`。这两个提交之后的候选集成未另行提交。
- 独立工作区先按授权 reset 到上述新提交并确认干净，再重放 `frozen.diff`，排除旧结果报告。原补丁 SHA-256 为 `0a24d7a92184fa67f48f35d86ecb4ac07230354d10fb48cbabeb1620a8da2553`；13/13 文件哈希与冻结清单相同。窗口前 Token 校验、Token/任务注册 21/21、foundation 与三处测试 167/167 通过。

## 唯一窗口门禁

指定聊天结束于本次检测信号 2026-10-22 19:06:31.341 UTC；本轮在 6.296 秒后启动 `bash scripts/check-all.sh --force`，执行至 19:15:39 UTC（北京时间 03:06:37–03:15:39）。一次快速预检与随后 38 次约 15 秒间隔采样均未观察到外部测试/构建进程，未因外部活动中止或重跑。caffeinate 随门禁结束退出。

| 本次实际检查 | 结果 |
|---|---|
| 前端全量 | 121 文件、1387 用例通过 |
| 后端全量 | 128 文件、1242 用例通过；1 项既有 benchmark 条件跳过 |
| 浏览器金丝雀 | 34/34 通过 |
| 架构、UI 契约、前后端 typecheck/build/lint、脚本回归 | 实际执行并通过 |
| 全部阶段 | 40 项：37 通过，仅 root/frontend/backend 三项 audit 失败 |
| 源码冻结 | 前后 HEAD、Git 状态和 1119 个受检文件哈希完全一致 |

**程序原始 `qualified=false` 保留，不改写为 true。** 监视器额外要求“任何非忽略路径事件为零”，捕获了 `frontend/public/.local-preview-manifest-test-dJKcEu` 的两次 rename。该路径、事件配对及时间与必跑的 `local-preview-plugin.test.ts` 创建/清理安全测试临时目录一致，且发生于 frontend-test 时段。独立 reviewer `window_result_review` 只读复核后认为属于高可信的测试自身临时写入归因；据用户原条件，另以 `window-acceptance.json` 记录本轮有效，绑定原始结果 SHA-256，未修改原结果或重跑。`fs.watch` 不提供 PID，15 秒采样不能绝对排除极短外部活动，此证据限制保留。

当次审计计数：root 2 high；frontend 1 high + 2 moderate；backend 2 high + 4 moderate。backend 的 moderate 数量与历史两轮的 3 不同，依赖文件未改，以当次原始审计为准。不同依赖树可能重复计数，不能相加成唯一漏洞数。**本轮有效仅满足用户限定的 M2 验收条件，不等于 npm audit 零漏洞通过或取得发布资格。**

## 窗口后验收

采用用户明确批准的 M1 备份隔离副本：原 Fc 备份 SHA-256 为 `e92e7677c325c84cac3eeac14f62da3e614ded34b2f09da50eb479cdec842a9c`。恢复前确认全新空库并校验 `pg_restore --list`，原 M1 容器未启动、原卷未挂载到副本。登录本身会增加审计；T02 原值保存也会更新审计；T05 原值保存会新增版本，因此全部浏览器和 API 验收均只连接副本。

截图严格沿用实验 A 硬化协议：Chromium 151.0.7922.34、1440×900、DPR1、zh-CN、Asia/Shanghai、相同启动参数及字体/动画/焦点/滚动/两次 RAF 稳定条件。

| 比较 | PNG 字节相等 | 计算样式相等 |
|---|---|---|
| 候选第 1 轮 vs A 基线 | 18/18 | 18/18 |
| 候选第 2 轮 vs A 基线 | 18/18 | 18/18 |
| 候选第 1 轮 vs 第 2 轮 | 18/18 | 18/18 |

两轮均无页面错误或业务写请求；未改容差、阈值或覆盖初始比较。产品清单、产品详情与公共组件的明暗主题和三种密度均纳入；已查看代表性实际截图。首次打开、刷新、重开均进入已登录业务页。

真实保存使用 `P-8C5DCE60` / `M1-LOCAL-20261022-LIME`，管理员 `U-LOCAL-RECONCILIATION-ADMIN`，每次通过正式预览登录并独立 `/api/auth/me` 核验。

- T02：PATCH 一次，200；提交前、独立 GET、刷新后资料哈希均为 `3f69ff11331346504bcd726fd004101f1db28941c83f9be4b5329a70234fcf55`。
- T05 成本：POST 一次，201；版本 3→4，新版本 `CV-BDE1EE94` / v4；旧历史保留、新旧业务 snapshot 完全相同，刷新并重开矩阵后数值匹配。
- T05 价格：POST 一次，201；版本 2→3，新版本 `PV-FEEA64C3` / v3；同样完成全 snapshot、历史、独立 GET 和矩阵 UI 回读核对。
- 唯一三次业务请求与预期路径一致，没有重放写入。没有执行 B01 空名称负向用例或扩展 B01–B07 范围。

保存脚本首次在页面加载前超时，原失败保留为 `post-window-journeys-result.json`。只读诊断证明脚本的 `**/api/**` guard 误拦截 `/src/api/…` Vite 模块，零业务保存；仅修正临时验收脚本的路径识别后，完整成功记录另存 `post-window-journeys-attempt-2.json`。这不是候选应用代码修复，不用后一次结果覆盖前一次故障。

## 证据、资源与复现

完整封存目录：`output/design-system-m2-1a-window-20261023/`。`evidence-manifest.json` 覆盖 219 个原始文件，含 40 阶段日志、原始监视器结果与归因、36 张候选截图、首次脚本故障、诊断、实际成功旅程、健康及清理结果。最终评审见 `independent-final-review.json`，集成及清理见 `integration-copy.json`、`integration-validation.json`；这些记录另附，不修改已封存文件。

API /health、/health/local-preview 与前端均 200；未登录产品接口为 401。验收时地址（现已停止）：`http://127.0.0.1:52464/products/P-8C5DCE60`；API `http://127.0.0.1:52463/health`。检查路径：产品详情→编辑资料→保存；产品中心→测算成本 / 价格体系→编辑→保存→刷新重开。

本任务 backend/frontend 已退出，52463/52464/32787 端口释放；浏览器均关闭；副本容器 `cogentia-m2-window-20261023-postgres` 已停止，副本卷 `cogentia-m2-window-20261023-data`、M1 原卷、样例与备份保留。验收后 Fc 备份 `accepted-clone.dump` SHA-256 为 `db4ea9032cdb389a2baf406d6175abd51d8637c031c17dc35341572e81c3b02c`，已通过 `pg_restore --list`。Colima 复用环境保持运行，没有停止其他任务资源。独立 worktree 已通过 Codex 归档为可恢复快照，并移除 checkout 与 Git 登记；归档前确认其仅含已在主工作区逐字节匹配的 13 个候选文件，无未整合修改。旧/新验证日志及恢复测试产物另保留于 `retained-worktree-artifacts/`；原封存 219 文件不变。主工作区 HEAD 仍为 `9604b93bf1373483172a535ade96067c09a150fa`，候选及这份新验收结果作为本地未提交修改保留。

需复现预览时，使用本机仍保留的私有配置，分别在终端运行：

```bash
docker start cogentia-m2-window-20261023-postgres
node /private/tmp/cogentia-m2-window-20261023/run-services-main.mjs backend
node /private/tmp/cogentia-m2-window-20261023/run-services-main.mjs frontend
```

后两个命令各占一个终端。此启动器面向完成集成后的主工作区，恢复同一隔离副本与自动登录入口。私有运行配置、账号清单与环境文件未复制到仓库证据或报告。

## 2026-10-22 历史记录（保留原结论与时间语境）

以下“当前”“本轮”“剩余条件”均指 2026-10-22 当时状态；不覆盖上文 2026-10-23 的实际结果。

### 历史：M2 批次 1a 基线修复通过，候选静默验收未完成

日期：2026-10-22。基线：`main` / `2f0193c3ce577e208f06d99276d3aa706bce678e`。

**三处已复现的基线测试时序问题已修复；同一冻结版本的两轮完整检查均满足“仅root/frontend/backend三项既有审计失败”。M2候选因静默验收窗口未满足而保持回退，尚未交付。** 本次没有提交、推送、部署、升级依赖、修改生产业务逻辑或改动B01–B07。

## 当前工作区与资格

主工作区仅保留三个测试文件修复及本批两份验收记录。三个测试文件的合并diff SHA-256为 `687aa3b7b88ccfec9b6722aa55b14d029495991217ebf054c858aeb0e7ff184e`。修复等待正确的目标状态并释放测试夹具，原有业务、安全、权限和分页断言含义、测试超时和并发设置均保留。具体根因、受控red、green与独立复核见[基线修复记录](baseline-lazy-routing-flake.md)。

| 最终基线检查（每轮） | 结果 |
|---|---|
| 默认完整前端 | 121文件 / 1386通过 |
| 后端 | 128文件 / 1242通过、1项既有benchmark条件跳过 |
| check-all脚本回归（含Nx夹具） | 28/28 |
| 浏览器金丝雀 | 34/34 |
| 架构、UI契约、前后端typecheck/build/lint | 均实际执行并通过 |
| 失败 | 仅root/frontend/backend三项audit |

最终两轮于15:11和15:21 UTC开始，耗时630.5秒、608.0秒，源码哈希、HEAD、Git状态均一致且源码事件为零。之前默认完整前端另有连续三轮121文件/1386通过。独立评审逐项核对了原始日志，未发现阻断问题。

root审计为2 high，frontend为1 high+2 moderate，backend为2 high+3 moderate；不同依赖树存在重复包，不能相加为唯一漏洞数。**这符合本次实验的既定预期，不等于完整零漏洞门禁通过或具备发布资格。** 原始证据与源码清单位于 `output/design-system-baseline-fix-20261022/revision-2/`。

## 实验 A：原协议不稳定，硬化协议可重复

回退基线的原协议连续3轮、每轮18组，两两比较54项中52项PNG字节相等、54项计算样式相等。不等项来自同一张暗色标准产品页，实际12个像素差异，边界x=1323–1415、y=59–87，最大通道差1。未精确复现初次候选185像素的图案，但已证明原协议在无代码变化时也存在采样不确定性。

硬化协议连续3轮、每轮18组，54项两两比较全部PNG字节相同、计算样式相同。Chromium `151.0.7922.34`，1440×900、DPR1、zh-CN、Asia/Shanghai，参数 `--force-color-profile=srgb --disable-gpu --disable-lcd-text`。每个新文档冻结transition/animation；目标元素就绪后等待字体与动画结束，blur、滚动归零、鼠标移至(0,0)，再等两次requestAnimationFrame，记录状态、样式、尺寸与PNG哈希。

组合硬化证明了本次三轮重复性，不能单独归因GPU、字体或动画。像素容差仍为零，原始失败图片保留。证据位于 `output/design-system-m2-ab-20261022/`，重点为`raw-comparison.json`、`hardened-comparison.json`、`harness-source.json`与`captures/`。

## 实验 B：原失败、修复与最终结果

用户允许其他聊天并行后，初始回退基线连跑两轮：第一轮仅三项审计失败；第二轮复现密码弹窗同步查询失败及后续assessment级联超时。补充复核观察到角色权限尚未就绪时点击禁用按钮的失败；首版两项修复后，完整门禁又暴露登录日志分页等待缺口。失败轮均保留，未被后续通过覆盖。

用户追加“想办法修复通过”后，三处分别经过受控时序复现和最小修复，最终取得上述同版本两轮完整检查结果。两轮允许并发并记录负载，126个样本中51个观察到外部测试/构建，未暂停其他聊天；不能据负载相关性认定资源竞争是根因。根因结论来自各测试的受控复现。

## M2候选重验：源码与聚焦检查通过，静默验收未完成

依据用户要求创建独立工作区 `/Users/junyu/.codex/worktrees/m2-1a-revalidation/Cogentia`，初始状态干净且HEAD与基线一致。先应用三处基线修复，再应用原冻结补丁，并排除旧 `docs/design/m1-20261022/m2-1a-results.md`。冻结补丁SHA-256仍为 `0a24d7a92184fa67f48f35d86ecb4ac07230354d10fb48cbabeb1620a8da2553`；13/13个候选文件与原冻结清单一致。

候选Token校验通过，Token/任务注册回归21/21、foundation及三处修复合计167/167通过，diff检查通过。全新只读评审未发现阻断性源码问题，确认此前PageHeader等效/媒体选择器及DataTable别名/终端padding漏检已修复，缓存输入覆盖完整。源码评审不替代最终运行验收。

15:37 UTC候选完整门禁启动后，检测到另一个Trada工作区的测试进程，因此该轮不具备静默资格。正常终止本任务门禁并保留原始日志；日志中的backend-test/check-all-tests失败由此次中断导致，不能当作已证明的候选回归。源码快照保持一致。随后逆向回退13个候选文件，独立工作区只留下与主工作区相同的三处测试修复。

之后从15:41:54至15:50:41 UTC观察自然窗口，共105个样本，其中56个有外部测试，最长连续空闲71秒，未达到预设180秒连续预检条件。未再次应用候选或重跑门禁，未暂停其他聊天。此观察只表明本次窗口未满足，不推断后续环境状态。

**剩余条件：同一候选在自然空闲窗口完成一次有效静默完整门禁（仍只允许三项既有审计失败），再按硬化协议完成两轮18/18 PNG与18/18计算样式比较、真实API旅程和健康检查，补齐最终独立评审，才能集成。** 本轮候选尚未执行这两轮图像/样式验收；不使用实验A或初次采样替代。

## 资源与证据

本轮未启动新的产品预览backend/frontend或截图浏览器。完整门禁的自有进程、caffeinate与测试临时数据库已退出/清理；自然窗口观察进程已结束。端口与容器最终检查见 `cleanup.json`。复用的Colima、其他任务资源、M1数据库容器/数据卷/样例均保留。

独立工作区暂留，用于尚未完成的同一M2验收；它没有运行服务，候选已回退，仅有三处已在主工作区保留的测试修复。负责人、集成目标与清理条件见 `worktree-manifest.json`。取得最终验收并核对集成内容后，再清理该工作区。

最新证据位于 `output/design-system-m2-1a-revalidation-20261022/`：`focused-results.json`、`candidate-file-check.json`、`candidate-code-review.json`、`b-results.json`、`interruption.json`、`rollback-noise.json`、`attempt-2/preflight-result.json`、`verification/`。首次setup失败尚未运行门禁，保留于`setup-attempt-1/`；不得计为产品失败。

初次17/18截图相等、185像素差异、旧门禁失败及回退的完整原始记录仍保留于 `output/design-system-m2-1a-20261022/`；本轮改写前的报告另存为 `output/design-system-m2-1a-revalidation-20261022/previous-m2-results-before-revalidation.md`，保留当时结论与时间语境。无失败记录被覆盖或隐藏。
