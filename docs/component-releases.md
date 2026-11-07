# 前后端选择性发布

Cogentia 保持模块化单体。发布单元是整个 frontend 镜像与整个 backend 镜像；业务中心仍共享应用、权限和事务，不按目录拼接不同版本的源文件。

## 发布入口

开发和上线只运行受影响检查，见[开发规范](development-standards.md#33-受影响检查)。共享代码与依赖也无需签名认证。发布入口不读取签名密钥、证明文件、本机验证收据或短时有效期；只读计划同样无需证明。

在服务器干净的 Git checkout 中核对完整 SHA，使用同一不可变归档生成本次所选镜像：

```bash
# 只读查看相对于线上各端版本的发布计划
bash scripts/staging-release-up.sh <full-40-character-commit-sha> --plan-only

# 自动选择需要更新的端；未指定 scope 时也是 auto
bash scripts/staging-release-up.sh <full-40-character-commit-sha> --scope auto

# 指定只更新前端、只更新后端或联合发布
bash scripts/staging-release-up.sh <full-40-character-commit-sha> --scope frontend
bash scripts/staging-release-up.sh <full-40-character-commit-sha> --scope backend
bash scripts/staging-release-up.sh <full-40-character-commit-sha> --scope all
```

普通发布更新已有、健康的 PostgreSQL/backend/frontend 环境，不会创建、重建或升级 PostgreSQL。未建立完整源版本身份的旧环境需要先核实部署来源；不得把 `local` 或猜测的 SHA 当成已验证版本。

首次初始化使用 `--bootstrap --scope all`，可先加 `--plan-only`。它只接受三个服务和精确 PostgreSQL 数据卷均不存在的环境，不允许覆盖旧库；无需签名豁免。

首次采用本流程时没有环境基线，必须联合发布。此后分别从线上 frontend/backend 自己的 SHA 比较到目标 SHA：

- 某一端目录内的源文件、构建配置、依赖等变化，要求更新该端。
- 公共部署输入或未分类的运行输入变化，要求联合发布。部署环境文件变化也要求联合发布。
- 文档、CI、检查器和测试文件等无运行影响的变化可以不重建应用；显式 `all` 仍可执行完整应用重发。
- 指定单端但遗漏另一端的必要变化时失败关闭；不会静默忽略待发布的 API、权限或页面改动。
- 默认自动模式发现应用与部署输入均未变化时，只核对运行身份并留下记录，不重启容器。

这里的依赖判断是保守的文件影响分析，不是 API 语义兼容性的自动证明。目标 SHA 只需完成受影响检查和受影响业务验收。后端接口变化必须兼容仍在使用的旧前端和已打开的浏览器页面；需要破坏性接口变更时，先增加兼容接口，再迁移调用方，最后单独评估旧接口退出。联合发布也不等于浏览器端同时更新。

## 构建、数据与身份

### 空间预检

发布前对目标 checkout、Docker 数据目录和备份目录的实际文件系统核对剩余空间及 inode，并检查镜像/构建缓存占用。下列都是只读入口；路径变量须先根据目标主机确认，不能复制猜测值：

```bash
df -h "$server_checkout" "$docker_data_root" "$backup_root"
df -i "$server_checkout" "$docker_data_root" "$backup_root"
docker system df
```

预算应覆盖本次不可变源码归档、所选镜像构建、后端 custom-format 新备份，以及保留旧组件与恢复证据的空间。发布脚本不会自动证明这些空间足够，也不会自动清理旧镜像或备份。共享主机备份健康工具的 6 GiB 余量加 `max(3 GiB, 最近各应用每日副本总大小×2)` 只覆盖每日备份准入估算，不替代发布构建预算；入口和安装状态限制见[运维工具](shared-maintenance-tools.md)。不足时报告所需空间和候选处理方案；未经授权不执行 prune、删库、删卷或删除其他项目恢复点。

### 不可变构建与记录

前后端镜像分别带自己的完整 SHA 标签、镜像 revision label 和镜像内版本文件。选中服务先构建，核对镜像 ID 与 revision，再以固定镜像 ID 的 Compose override 执行 `up --no-build --no-deps` 更新，并等待就绪；启动不依赖可被改绑的镜像标签。前端 Nginx 通过 Docker DNS 定期重新解析后端地址，支持后端容器独立更换。

### 构建一次与制品晋升

当前已实现的是**同一次发布内构建一次、按固定镜像 ID 启动并核验**。`staging-build.sh` 是独立容器构建检查，不产生可供发布器接受的不可变制品证明；后续发布仍从批准 SHA 的归档调用构建，Docker 可按自己的有效层缓存复用工作。不能把“标签相同”或“之前 build 通过”当作跳过发布构建的凭证。当前没有独立 prepare/promote 或接收预构建镜像的命令选项。

本机 dist 与发布 Linux 的平台、依赖或构建参数可能不同，不能直接复制代替镜像构建。当前不提供独立制品晋升命令，也不要求未来制品签名或短时证明。

当前 Dockerfile 在 `npm ci` 前仅复制 `package*.json`；引入 shrinkwrap 时需同步相应构建输入。

### 发布记录与数据保护

环境文件同目录下的 `.cogentia-releases/<Compose项目名>/` 保存本机发布记录，不入 Git，也不得放入 Web 静态目录。发布锁固定为宿主机 `/tmp/cogentia-release-<Compose项目名>.lock`，不同环境文件不能绕过同一项目的互斥。每次记录包含：

- 目标提交、请求范围、实际选择范围和影响文件。
- 发布前后的每端 SHA、镜像名称/ID、容器 ID，以及 PostgreSQL 容器身份。
- 环境文件内容指纹、阶段状态、时间和备份证据；不保存环境明文或密钥。

选中 backend 时，工具在构建完成、替换容器之前自动执行现有 PostgreSQL 备份脚本；`pg_dump -Fc` 落盘后用 `pg_restore --list` 校验，并把备份 SHA-256 写入记录。纯前端发布不重复备份。发布锁、构建后以及备份后的基线复核会阻止并发或环境漂移；未选择的服务须保留原容器和镜像身份。

数据库结构升级仍受加法式迁移规则约束。数据库运行时、密码、存储或主版本调整必须另行评估和执行；应用选择性发布不会自动处理 PostgreSQL 配置变更。

出库来源的版本化引用存储另见[读写与恢复兼容性](outbound-source-storage.md)。新读器兼容旧内嵌数据不代表旧镜像兼容新写入；发布前必须核对该方向的恢复边界，不能只凭追加式 DDL 判断可直接回退应用。

## 独立上线核验

发布命令最后输出本次 `release.json` 的绝对路径。`runtime-verified` 只表示容器与镜像内版本已核实，公网和业务验收还需独立完成：

```bash
node scripts/release-verify.mjs postflight <full-40-character-commit-sha> \
  --env-file <absolute-env-path> \
  --release-record <absolute-release-json-path> \
  --base-url <public-origin> \
  --health-path /cogentia/health --live-path /cogentia/live --page-path /cogentia/ \
  --protected-path /cogentia/api/products --public-asset-prefix /cogentia/
```

核验按记录中的 frontend/backend 各自版本、容器与镜像身份检查，拒绝伪装成同一版本；继续检查 PostgreSQL/backend 健康、页面 200、未登录 API 401，以及公网 JS/CSS 与前端容器内文件的 SHA-256 一致性。未提供记录的旧命令仅适合两端都应等于同一目标 SHA 的联合发布。

本地、部署远端和服务器 checkout 的目标 SHA 仍须一致；混合部署时，未更新服务保留较早的源 SHA 是合法且必须如实记录的状态。只做受影响检查与相关业务验收，不自动扩大到整库。

## 失败与恢复

### 已授权 PostgreSQL 日志维护后的身份登记

数据库日志限制重建会改变容器 ID。不得编辑旧发布记录来消除身份差异，也不得让发布器忽略差异。仅当镜像、数据卷、完整数据库配置、环境、网络及应用容器/版本均未变化，且新的日志限制为 `json-file`、`10m` × `3` 时，可使用独立维护入口。它不重建容器、不写业务数据、不发布应用。

先保存重建前的 Docker inspect 原始文件和 SHA-256；文件必须由执行用户持有、权限为 0600，并存于受限运维目录。重建后的 PostgreSQL 与 backend 必须 healthy，frontend 必须运行；同一服务仍有停止态回滚容器时先按已批准流程核验并处理其保留方式，入口不会忽略重复容器。

```bash
# 在精确、干净、已验证的工具提交上，先预演（默认不修改发布状态）。
sudo node scripts/release-maintenance.mjs <full-tool-commit-sha> \
  --env-file <absolute-env-path> --original-inspect <private-original-inspect.json> \
  --original-sha256 <verified-original-file-sha256>
# 预演通过后，相同参数追加 --apply 显式登记。
```

入口使用正式发布的同一宿主机互斥锁，重新核验运行状态、工具提交和环境文件，再以原始字节比较执行当前指针的原子更新。新记录类型为 `postgres-log-maintenance`，状态为 `maintenance-verified`，记录原因、时间、工具 SHA、前后完整容器 ID，以及旧指针和私有 inspect 证据的路径/哈希。应用 SHA 保持原值，不把维护冒充为应用发布。

旧 `release.json` 不变，旧 `latest.json` 原始字节保存在新维护目录的 `latest-before.json`。`latest.json` 是当前状态指针快照，登记后指向维护状态；证据目录须随发布状态一起保留，不可独立清理。发布器必须验证全部证据和身份后才能使用该基线，`--recover` 不能绕过它。登记后再次核验失败时，仅在当前指针仍是本次写入值的条件下恢复旧指针；保留失败现场和证据。此回退只恢复状态指针，不恢复数据库或容器，因此后续发布会继续因旧身份不符而拒绝，需先调查再登记。

一次登记只接受完整的应用发布基线，不允许串联或覆盖未消费的维护记录。正式应用发布成功后产生正常发布记录，并保存使用过的维护基线哈希。

- 构建或备份失败时，不替换任何服务；保留失败记录。若所有服务仍精确匹配发布前基线，可以修复原因后重试。
- 服务只更新了一部分、实际版本漂移或镜像版本不符时，停止并保留失败现场，不自动回滚、不覆盖为成功状态。先读取失败记录并核查实际容器、备份及数据库迁移情况。
- 已明确失败原因后，可用 `--recover --scope all --plan-only` 预演，再用 `--recover --scope all` 联合向前修复。它只接受 PostgreSQL 仍健康且身份未变、应用仍匹配失败前基线或该次记录的已构建镜像；应用容器可不健康，但不得变成未知来源；仅失败的首次初始化允许补齐尚未创建的应用容器，且 PostgreSQL 必须已经健康并匹配初始化记录。恢复会重新备份，不恢复数据库，并用 `recoveryOf` 保留失败追溯。普通发布不会自动启用恢复。
- 发布工具拒绝目标提交落后于任一运行端或来自分叉历史。优先用经过验证的向前修复提交恢复；旧镜像 ID 是恢复证据，不是数据库兼容性的证明。
- 确需回退镜像或恢复数据库时，先明确兼容性、影响和授权范围。数据库恢复继续使用原来的停服、备份校验和显式确认流程；不得把发布失败当成数据库恢复授权。
- 发布锁残留时，先核对对应锁目录内的 `owner.json` 与进程，仅清理已确认退出任务的锁。保留失败记录和备份，不用删除它们来绕过版本检查。

## 本轮安全边界

postflight 同时检查 `/health` 的 `data.status === 'ready'` 和 `/live` 的 `data.status === 'ok'`；子路径部署须显式传 `--live-path /cogentia/live`。备份附带校验和、manifest 与可选加密/异地复制，详见 [备份保留规则](release-backup-retention.md)。本轮没有运行 Docker 构建，未调整基础镜像 digest、容器运行用户或 capability；现有 tag 基础镜像和 root 运行仍需另行完成 `staging-build.sh` 与运行验收后加固。
