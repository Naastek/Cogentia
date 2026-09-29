# Cogentia 发布备份轮换清单

`scripts/cogentia-backup-retention.mjs` 只检查 Cogentia 的 `.cogentia-releases/cogentia-staging/<run>/backup/cogentia-*.dump`。它不修改发布记录，不触及 daily、checkpoint、pre-restore、旧专项备份或其他项目，也不提供删除入口。当前发布记录只有备份路径和 SHA-256，缺少异地副本与隔离恢复证据；共享日备份锁的可调用契约也未在本仓库定义，因此清单始终标记 `actionable: false`。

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

目前没有自动化 `apply`。待共享锁、证据结构和原子审计写入明确后，应另行评审执行器；不能将本清单的 `candidates` 直接喂给 `rm`。
