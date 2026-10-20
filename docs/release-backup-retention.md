# Cogentia 发布备份轮换清单

`scripts/cogentia-backup-retention.mjs` 的默认发布清单模式只检查 Cogentia 的 `.cogentia-releases/cogentia-staging/<run>/backup/cogentia-*.dump`。该模式不修改发布记录，不触及 daily、checkpoint、pre-restore、旧专项备份或其他项目，该发布目录仍不提供删除入口；另有普通备份 apply 入口，见下文。当前发布记录只有备份路径和 SHA-256，缺少异地副本与隔离恢复证据，因此清单始终标记 `actionable: false`。共享日备份锁与执行器源码现已纳入 [shared-maintenance](../scripts/shared-maintenance/README.md)，但服务器安装版本及锁的实际生效情况仍须现场核验；该只读清单不因此获得执行能力。

## 生成并复核清单

在服务器上使用与当前发布脚本相同的 checkout 执行：

```bash
node scripts/cogentia-backup-retention.mjs > /tmp/cogentia-release-retention-plan.json
```

工具从固定的 `/opt/cogentia/current/.cogentia-releases/cogentia-staging` 读取。仅为本地测试或对另一个已核实的 Cogentia 发布目录做只读检查时，可传 `--release-root <绝对路径>`。路径任一目录是符号链接时失败关闭。`digest` 是清单内容的 SHA-256；每次重新扫描、重新计算后都应生成新清单，不能用旧 digest 作为未来删除许可。

`items` 给出逐份保护原因；`candidates` 只表示当前记录中没有命中已知保护规则的**复核候选**。默认保护最近四份、当前及上一前后端组件版本涉及的记录、失败/未知状态、缺失或不匹配的元数据、恢复/首次初始化记录、显式 pin 和唯一记录与完整哈希匹配的发布恢复点。若 `latest.json` 无法给出完整身份，则全体保护。工具逐文件核对普通文件身份、大小、`PGDMP` 文件头与完整 SHA-256，但没有执行 `pg_restore --list` 或隔离恢复。

可在发布根目录建立 `retention-pins.json`，内容为发布目录 ID 到保留理由的对象，例如：

```json
{
  "1790614380519-0000598cd90e": "月结前恢复点，待业务核验后复查"
}
```

pin 文件本身必须是单链接普通文件且小于 1 MiB；格式不合法会中止清单生成。清单不会改动 pin 文件。

## 首批清理前的现场步骤

1. 核对运行中 frontend/backend 容器的完整 SHA、当前和上一组件版本、`latest.json`、所有失败/恢复发布记录及专项 pin。遇到漂移、未知用途、跨月或长期留存要求时暂停。审计报告中“23 份、6.282 GiB”只是旧快照上限。
2. 重新运行清单，核实候选文件与 `release.json` 的路径、大小、哈希。对待处理的每一份执行完整 `pg_restore --list`。主协调还需对选定保留备份完成独立的异地复制及哈希核对，在隔离数据库完成恢复和业务不变量核验，并记录备份 ID、源/目标哈希、时间、PostgreSQL 版本、恢复结果与责任人。较新备份不会复现较旧时点；核实业务批准的时间窗口。
3. 查询并遵守服务器实际共享备份锁及发布锁。发布锁固定为 `/tmp/cogentia-release-cogentia-staging.lock`；共享锁路径和获取方式必须从服务器现行脚本核实，不可猜测。任何锁持有、发布中或清单变化都停止本批。不要清理锁来绕过检查。
4. 首批最多选最旧的 1–2 份。删除前再次核对清单 digest、保护集、每份路径/设备/inode/大小/完整哈希、异地副本与隔离恢复证据，并确认同一批内没有新发布。若任何一项变化，重新生成并审阅清单。不要追随符号链接或使用通用通配删除。
5. 每删除一份，在发布目录外的独立、持久、限权台账写 tombstone：原路径、发布 ID、大小、哈希、清单 digest、删除时间、操作者、批准依据、异地副本和恢复证据位置。保留原 `release.json` 与备份哈希，不把新备份路径写成旧文件。核对实际磁盘释放、剩余恢复点、主服务健康及业务读路径，再进入下一批。

发布恢复点没有 `apply`，不能将本清单的 `candidates` 直接喂给 `rm`。普通备份执行器也拒绝 `.cogentia-releases` 内的全部路径。

## 共享主机边界

本文的发布备份清单保持只读。主目录既有运维草稿记载：2026-10-06 经单独授权实施了共享主机定时保留、容量保护、锁及本机状态检测；本次文档核对保留这条历史记录，未重新核验服务器安装或运行状态。共享主机每日保留和状态检测是另一条运维流程，本次已接收源码、安装/回退入口及执行边界见[运维源码边界](shared-maintenance-tools.md)。两者不是同一删除入口，不得把旧清单直接当作未来删除许可；Trada 特殊历史备份仍须逐项授权，异地/付费存储与外部告警目标也须分别明确范围。

## 普通备份的校验、复制与加密

`backup-postgres.sh` 在 `pg_dump -Fc` 落盘且 `pg_restore --list` 通过后写入 `<dump>.sha256` 和 `<dump>.manifest.json`，包含 SHA-256、字节数、UTC 生成时间、PostgreSQL 版本/用户/数据库、用途（ordinary/release/special-recovery-point）和解码结果，并再次核对 checksum。不会覆盖同名既有档案。配置可来自调用环境或部署 env：

- `BACKUP_REMOTE_TARGET`：获准的 rsync 目标；使用 `rsync --archive --checksum` 复制，不删除目标旧档。
- `BACKUP_REMOTE_REQUIRED=true`：缺少目标或复制失败使整次备份非零退出；已经校验的本地档保留。非必需复制失败会显式告警，本地备份仍可成功。
- `BACKUP_ENCRYPTION_KEY_FILE`：限权 GPG 口令文件，用 `gpg --symmetric --cipher-algo AES256` 生成 `.dump.gpg` 及独立 checksum/manifest。加密失败使备份失败，本地明文保留。配置加密时不会把明文 dump 发往远端。密钥应独立托管并备份；不得与存储副本一起公开。

解密应在限权目录执行，先核对密文 checksum，再解密为原文件名；原始 `.dump.sha256` 与 `.dump.manifest.json` 一同传递并保留：

```bash
node scripts/backup-integrity.mjs verify /secure/cogentia-TIMESTAMP.dump.gpg
gpg --batch --pinentry-mode loopback --passphrase-file /secure/backup-passphrase \
  --output /secure/cogentia-TIMESTAMP.dump --decrypt /secure/cogentia-TIMESTAMP.dump.gpg
node scripts/backup-integrity.mjs verify /secure/cogentia-TIMESTAMP.dump
```

checksum 不能证明数据库语义正确，rsync 成功也不能证明异地灾难可恢复。本文未宣称已经配置异地目标、加密密钥、定时任务或完成真实恢复演练。

## 普通备份保留执行

```bash
node scripts/cogentia-backup-retention.mjs --backup-dir /absolute/ordinary-backups
# 必须先取得该目录与清单范围的删除授权
CONFIRM_BACKUP_RETENTION=YES node scripts/cogentia-backup-retention.mjs \
  --backup-dir /absolute/ordinary-backups --apply
```

默认只读。执行只删除命名为 `cogentia-YYYYMMDD-HHMMSS.dump`、超过七天且不在最新四份中的且 manifest 明确标记 `purpose: ordinary` 的普通档；用途未知时保护。manifest 中 `release`、`releaseId`、`pin`、`recoveryOf` 非空时保护，pre-restore 等特殊命名保护，发布目录全部拒绝，因此当前/上一发布 pin 永不进入删除集。密文、未知扩展名和校验元数据不删除。`--release-root` 仍是原来的只读发布清单。

apply 要求 `CONFIRM_BACKUP_RETENTION=YES`，校验目录无符号链接、所有 dump 的 manifest/checksum、完整哈希及本机 `pg_restore --list`，然后重扫比较清单；任何验证失败均在首笔删除前中止。主机必须安装兼容版本的 `pg_restore`。删除输出含删除清单和保留清单，保留原 checksum/manifest 作为证据；授权执行者应将 stdout/stderr 保存到独立限权审计目录。文件系统删除失败可能已完成前序删除，不能当成原子事务。

普通备份与 apply 共用目录 `.retention.lock`，禁止并发；这不代替共享主机现场锁或停止外部写入者的协调。残留锁需核对进程归属后人工处理。执行前仍需核验异地副本、恢复演练、业务保留要求与共享锁；本轮未安装定时保留，也未执行真实删除。

## 恢复与自动回滚

恢复来档默认必须有匹配 `.sha256`；仅缺失 checksum 可用 `--allow-unverified-archive` 显式警告放行，checksum 错误不可绕过。保留 `RESTORE` 交互确认与 backend 停止要求。恢复前检查备份盘和 PGDATA 余量（数据库大小两倍、来档三倍再加 1 GiB 的保守预算），生成新回滚档并校验 checksum 与 `pg_restore --list` 后才重建 schema。

schema 重建或导入失败时 trap 自动校验并恢复回滚档一次；成功或失败都报告且非零退出，backend 保持停止。断电、SIGKILL、磁盘/数据库持续故障可能阻止自动恢复，必须保留回滚档并人工处理。实际恢复与演练均需明确授权，本轮只通过桩测试验证分支，未写任何数据库。
