# 共享主机备份工具边界

本次整合纳入已有共享运维源码，并保留 `0d26e1c` 的备份日期修复。安装、保留、容量、恢复演练及回退说明统一见[共享主机运维 README](../scripts/shared-maintenance/README.md)。源码入库不表示服务器已更新，历史执行记录不授予未来维护权限。

## 本次接收范围

- 每日备份、保留规划与执行器、安装前哈希、systemd 单元、日志重建及恢复演练工具均已纳入；原主目录草稿保持原样。
- 日期健康检查保留“上海时区、06:00 前尚未发布用昨日窗口、当日已发布用今日窗口”的修复及测试，不回退到旧草稿。
- 已接收 `feat/bounded-gzip-materialization` 的 `compressed_restore.py` 和 `test_compressed_adapter.py`；原有 `test_compressed_restore.py` 仍保留。工具只为不超过 512 MiB 的自包含 Trada 备份生成额外 gzip 副本，保留原件，并拒绝 Richer 外部依赖；它不覆盖所有 Trada 日备份，也不改变保留策略。源码和合成恢复测试不等同于生产安装、运行或完整恢复验收，具体边界见[有界压缩副本](../scripts/shared-maintenance/README.md#有界压缩副本)。
- 本次 Cogentia 应用发布不会运行 `install.sh`、保留清理、存储 GC、日志重建或恢复演练。数据库瘦身、跨项目维护及任何删除仍按各自授权处理。

## 校验与现场边界

```bash
python3 -B -m unittest discover -s scripts/shared-maintenance -p 'test_*.py'
bash scripts/shared-maintenance/test-daily.sh # Linux / GNU date
bash scripts/shared-maintenance/test-storage-gc.sh # Linux / GNU tools，仅合成文件与服务桩
```

服务器上的只读容量入口为 `python3 scripts/shared-maintenance/backup-health.py --preflight`，仅在目标主机的目录及服务已核实后使用。它保留 6 GiB 余量并预算新备份空间；应用构建还须按[发布规程](component-releases.md#空间预检)测量峰值。配置文件、Git 提交、模拟测试和历史报告均不能替代现场运行身份与健康核验。
