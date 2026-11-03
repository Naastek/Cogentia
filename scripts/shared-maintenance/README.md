# 共享主机备份运维源码

## 容量治理与定向升级

每日保留按最新 N 个已验证完整业务日期计数；不足 N 个全留。近期缺日只告警，不阻断更旧完整集合回收，健康检查仍报告缺口。Trada 同日 v4 revision 成组保留且必须连续，旧 v3 不占完整日期配额；非法/未来日期、异常路径、内容校验失败仍拒绝执行。Linux 回归入口：`bash scripts/shared-maintenance/test-daily.sh`（对应 `test_daily_retention.py`）。


当前候选修复三处运维契约：`backup-health.py` 识别 Trada v4 及连续的同日 revision，旧格式单列人工复核；`cogentia-release-retention-plan.py` 校验发布 dump 的 checksum/manifest，并继续拒绝缺失的必要恢复点；`shared-backup-retention` 与 Trada 发布共用部署锁，支持显式 `--category=daily|checkpoint|all`。

默认 `all` 仍要求选定范围全部验证通过后才执行；`--project=trada --category=checkpoint --dry-run` 可以在日备份缺日时独立核验发布备份，既不创建新备份，也不取消旧格式/额外证据/失败恢复点保护。`--apply` 仍须获得对应删除范围授权。锁顺序固定为共享备份锁后 Trada 发布锁，已有 writer 的 fd 8 按文件身份复用；锁争用拒绝执行，不删除锁。

安装只能精确替换审核过的三个目标文件，并核对各自 live 基线 SHA、备份原件、验证安装后字节及权限。不要使用本目录旧的整体 `install.sh` 覆盖主机：线上 v4 writer/verifier 的版本由 Trada 发布覆盖声明管理，仓库中其余文件不因本轮候选而自动获得升级资格。更换 retention 前必须同步 Trada 已审查的 `release-coverage.json`/验证器绑定并协调正式发布；候选代码、隔离测试通过不等于已经安装或实际备份成功。

独立回归：`test_backup_health.py`、`test_release_plan.py`、`test_retention_categories.py`。最后一组使用 Linux 真实 flock 和合成 worker，在非 Linux 上明确跳过；macOS 的通过或跳过不能代替 Linux 验证。旧 v3、不完整 checkpoint、失败现场的退役仍须逐项清单和单独授权，不能把“缺当前覆盖”自动视作可删除。


## 仅补备份，不清理

`shared-project-daily-backup --backup-only` 显式生成或重新校验当天 Cogentia、Trada（含共享登录与 Richer）、HWSC 集合，沿用同一共享锁、权限、容量预检及所有组件验证。全部通过后记录 `retention-skipped`，不调用保留清理；无参数时保留原来的备份后清理行为。未知或多余参数在取得锁前以 2 退出。

该模式不补造历史日期，不改变七天策略；缺日告警仍需如实保留。执行隔离恢复演练前须核对当天集合、校验和、空间与内存余量。`python3 -B -m unittest test_backup_only.py` 在 Linux 上使用合成 worker 与真实 flock 验证参数、互斥、失败退出和无清理分支，不访问生产数据。

这组文件管理现有 Cogentia/Trada/HWSC 主机的备份，不属于业务应用启动 seed。来源是 2026-10-06 服务器已安装脚本；`BASELINE.sha256` 固定安装前版本。不得将本目录直接应用到其他主机。

本次整合只接收源码，不自动运行安装、清理、恢复或跨项目维护。`backup-health.py` 已包含 `0d26e1c` 的上海时区及当日副本发布窗口修复；服务器安装版本须另外核验。下文 2026-10-06 的结果保留历史语境，不作为当前主机状态或后续执行授权。

## 保留与失败边界

- Cogentia、Trada 每日必须具备 Asia/Shanghai 今天及前六天的完整有效副本，才允许执行过期清理；Trada 保留集合必须为全组件 v3。HWSC 原十四份规则不变。
- Cogentia 发布保留最新四份，以及当前/上一组件版本、pin、特殊恢复点。四份是最低保护，不是绝对数量上限。记录 JSON 不删除。
- 哈希、组件或日期缺失时失败关闭，不以少保留恢复点换取清理成功。先规划、完整验证所有类别，再执行。缺日会阻塞清理直至补充有效恢复点或该日期退出窗口；不得伪造历史日期。
- 共享 `flock` 覆盖备份、清理、安装和恢复演练。`--lock-held` 必须继承正确 fd 9，不能作为跳锁开关。
- Cogentia 发布目录锁仍与发布程序互斥。新增 `retention-owner` 记录 PID、主机和时间，正常退出及 INT/TERM 清理；SIGKILL/断电可能遗留。超过两小时触发本地告警，但绝不自动删除未知锁。人工核对 owner、进程、发布活动后才清理。

## 容量与状态

每日备份开始前必须保留 6GiB 运行余量，另预算 `max(3GiB, 最近三个应用每日副本总大小×2)` 的新备份空间。空间不足则不开始备份，也不删除旧副本。这是保守准入估算，不是文件系统配额；持续增长仍依靠监测和人工处置。

每小时和备份失败后更新 `/var/lib/shared-maintenance/backup-health.json`（root 0600），检测：连续日期、全组件版本、积压、systemd 失败状态、磁盘余量、超过两小时的锁和临时目录。每日任务 03:30 启动，缺今日检测宽限至 06:00。完整哈希仍由备份/保留脚本执行，小时检查不能冒充完整性检查。

```sh
sudo cat /var/lib/shared-maintenance/backup-health.json
sudo systemctl status shared-backup-health.service shared-backup-health.timer
sudo journalctl -u shared-backup-health.service --since today
sudo /usr/local/libexec/shared-maintenance/backup-health.py --preflight
```

没有配置外部通知目标；本机状态不代表有人收到告警。异地和付费存储延期，不上传数据库、附件或秘密。恢复密钥需要单独授权的保管与演练方案，不得打印或提交。

## 有界压缩副本

`compressed_restore.py` 接收单个自包含 Trada 备份目录，创建额外 gzip 副本，或恢复到新的空目标路径；两种写入都要求显式 `--apply`。原备份和已有目标不覆盖、不删除。默认共享备份锁；最多 512 MiB 输入，至少保留 9 GiB 空间；所有文件须为调用方持有的限权普通文件。恢复还要求调用方保存的可信 index SHA256，并通过原备份 manifest 验证器。

该工具拒绝含 Richer 外部依赖的集合，不适用于超过限额的完整日备份。它未接入每日备份、保留或安装脚本，也未自动获得生产执行资格；不能把额外压缩副本大小当作已释放空间。扩展外部依赖闭环或容量限制须先完成设计、测试和范围确认。

```sh
python3 -B -m unittest discover -s scripts/shared-maintenance -p test_compressed_adapter.py
python3 scripts/shared-maintenance/compressed_restore.py --help
```

## 安装与回退

先完成针对性测试和仓库门禁，核对目标主机与安装前哈希，再显式 `sudo bash install.sh --apply`。安装保留原运维文件到 `/var/backups/shared-maintenance/hardening-*`；修改 systemd 配置只 daemon-reload，启用新的状态检查 timer，不重启数据库或业务服务。安装前哈希不符会停止；后续升级应审阅差异并更新 baseline，不能绕过检查覆盖并行修改。回退按该目录逐项恢复原运维文件并 daemon-reload，不恢复业务数据库。

`postgres-logging.override.yml` 仅准备 10MB×3 日志配置。当前数据库容器只有重建后才生效。分别核对 Cogentia、Stoka、Richer Compose identity 和持久卷，安排每个数据库短暂中断并单独验收；未经中断授权不执行，禁止 `down -v`。不能把已保存 override 报成日志已限额。

## Trada 特殊发布备份复核

现有 33 组全部保留，本轮不新增删除授权。每组登记目录、manifest、日期、用途、组件配对、依赖 release、字节数、保留理由、负责人和复核期限：

|分类|处理规则|
|当前/上一发布及其普通、停写配对|保持保护，成功后续发布和恢复核验后重新判断|
|额外证据/专项修复/pin|业务负责人确认用途；每月复核，解除保护必须单独授权|
|孤立、未分类、缺组件配对|保持保护；七天内调查来源，不按年龄自动删除|
|普通历史且配对完整|列出逐项候选、剩余恢复集合和空间收益，取得逐项授权后才执行|

数量或容量超过预算产生复核事项，不自动取消保护。源码 release/node_modules 清理与数据库恢复点清理必须分开审批。

## 恢复演练范围

`restore-drill.sh --apply` 仅显式运行：检查哈希，使用现有 PostgreSQL 镜像、独立标记卷、`--network none`、不映射端口，每次一个 1GiB/0.5CPU 容器，不启动应用、通知、调度或同步。不挂载生产数据卷，不使用生产凭据。启动前要求主机至少 1.5GiB 可用内存；可用内存低于 384MiB 或可用空间低于 9GiB 立即停止本演练容器。日志保存在本机限权目录；恢复库仅运行表扫描和约束元数据检查，不输出业务行。

结束停容器并保留卷，不移除数据库。恢复数据占用纳入容量状态，后续清理需明确授权。数据库成功恢复不能替代附件引用核验、密钥解密和完整登录/API 用户旅程；报告必须分别标记完成与未验证。

```sh
python3 -B -m unittest discover -s scripts/shared-maintenance -p 'test_*.py'
bash scripts/shared-maintenance/test-daily.sh # Linux/GNU date
bash scripts/shared-maintenance/test-storage-gc.sh # Linux/GNU tools; synthetic files and service stub
```

## 2026-10-06 已应用状态与重建方式

三个 PostgreSQL 容器已逐个重建并读回 `10m × 3`，相同镜像 ID 和原数据卷保持不变。旧 Stoka/Richer Compose 标签指向的历史文件已经不存在，因此实际重建使用 `recreate-postgres-logging.py` 经测试的 Docker 本地 API：复制运行配置，只改日志参数，镜像固定为原 ID；留存已停止旧容器，失败回退。仅三个固定目标可执行，挂载/端口不符会拒绝。脚本不升级镜像、不删除卷，也不重启依赖应用。

Stoka 应用在该数据库短暂中断时发生一次自动重启，随后容器与 HTTP 健康均通过；Cogentia/Richer 应用没有重启。10月6日人工批准已完成，不代表今后可无批准重复中断。

Cogentia 仓库 Compose 已补入相同日志设置。Trada 的上游源码仓库本轮未修改，其后续部署必须携带本目录 logging override；小时状态检测会报告任何日志配置回退，不能把当前生效等同于所有未来部署已自动接入。

三套 PostgreSQL 的恢复表读取、七套 SQLite 及附件检查已完成；本轮用户随后明确授权清理可再生演练副本，因此5个专属演练容器/卷及7个SQLite临时复制件已清理，证据与原备份保留。正常演练脚本默认只停容器，绝不自动删库；本次例外不扩大后续清理授权。
