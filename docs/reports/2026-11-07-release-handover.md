# Cogentia 发布接手结果

## 交付结果

2026 年 11 月 7 日（上海时间），已完成原任务的验证续接、发布证明签发、前后端联合部署、独立线上核验与 GitHub 推送。

目标完整提交：`6c67420509b3dbae432708acf5f292d03ec7d6f8`，包含 `8e307a2`。未改写目标提交或混入本任务报告。

真实发布工作区为 `/Users/junyu/DevProjects/Cogentia`，不是平台任务工作区。本任务分支仅保存此交付记录。

## 验证与发布证据

- 接手时原 `check-all.sh --emit-attestation` 进程仍在运行，未重复启动或终止。
- 本轮统一门禁最终状态 `passed`，用时约 555 秒。原始记录：`output/verification/2026-11-06T16-53-12.941Z-28496/timings.json`（真实工作区内，忽略提交）。
- 原会话的隔离容器构建通过记录已只读复核；本次正式发布另在服务器从目标提交不可变归档成功构建两端镜像。
- 发布证明使用原会话已经启动的密钥管理注入流程生成；服务器签名、目标 SHA 与有效期核验通过。未创建新凭据，未复制密钥到报告。
- 服务器空间预检约 28GB 可用，inode 充足；发布后约 26GB 可用。未清理镜像、数据库卷或其他项目备份。
- 部署仓库先接收目标提交，服务器 `/opt/cogentia/current` 通过 `git pull --ff-only` 到达同一 SHA，工作区干净。
- 正式入口 `staging-release-up.sh` 的自动范围为前后端联合发布。服务器构建约 770 秒，主要等待软件源更新及系统包下载；未修改共享主机网络或 Docker 配置。
- 后端替换前已执行 `pg_dump --format=custom`，并通过备份格式校验，发布记录保存备份校验和。
- 备份：`/opt/cogentia/current/.cogentia-releases/cogentia-staging/1793984587325-6c67420509b3/backup/cogentia-20261107-011557.dump`。
- 发布记录：`/opt/cogentia/current/.cogentia-releases/cogentia-staging/1793984587325-6c67420509b3/release.json`，状态 `runtime-verified`。
- 前后端镜像与容器源版本均为目标完整 SHA；PostgreSQL 容器身份未变，未重建数据库。

## 独立线上核验

正式 `release-verify.mjs postflight` 返回成功，另从本机访问公网复核：

- `https://111.231.23.215/cogentia/` 页面正常。
- `/cogentia/health` 返回数据库 `ready`；`/cogentia/live` 返回 `ok`。
- 未登录访问 `/cogentia/api/products` 返回 401。
- 公网三个 JS/CSS 资源的 SHA-256 与前端容器文件一致。
- 容器、镜像、各端版本与本次发布记录一致。
- 同机 Stoka、Richer 应用和数据库保持健康，未操作其服务。

本次变化为工程规则、依赖与工具链，无新增业务界面或业务数据流程；上述验收不宣称对全部业务页面逐项人工验收。

## 推送与保留事项

线上核验通过后已推送 GitHub。通过 `git ls-remote` 回读确认：部署仓库 `main` 与 GitHub `main` 均为目标完整 SHA；真实工作区与服务器 checkout 同样一致且干净。

共享备份保留脚本在恢复点文件全部缺失时的潜在缺口，按交接要求保留为范围外待修复项。本次未安装或执行该维护脚本，也未修改同机其他项目。既有备份、数据卷与恢复证据均保留。
