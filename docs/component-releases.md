# 前后端选择性发布

Cogentia 保持模块化单体。发布单元是整个 frontend 镜像与整个 backend 镜像；业务中心仍共享应用、权限和事务，不按目录拼接不同版本的源文件。

## 入口与范围

仅在目标环境与范围已获授权、[阶段门槛](development-standards.md#阶段与交付终点)满足后执行。开发默认复用 Mac 项目主工作区，额外工作区条件见 [AGENTS.md](../AGENTS.md)；服务器接收已验证提交用于部署，不在发布 checkout 混入未完成改动。先核对 remote 用途，将提交传送至实际部署仓库，服务器 `git pull --ff-only` 后确认 `git rev-parse HEAD` 恰为目标完整 SHA；最终 GitHub 推送位于线上验证之后。明确只做分支备份时不执行部署。

服务器发布必须提供 HMAC 验证证明。发布入口在 `git archive`、Compose 和构建之前校验完整 SHA、HMAC、必需字段和有效期（最多 15 分钟）；缺失、过期、错 SHA 或签名不符均拒绝，包括 `--plan-only`。证明绑定源码与依赖指纹及当次通过的浏览器金丝雀、漏洞审计。它不是独立构建制品证明，也不替代业务验收与上线后的独立核验。

在可信验证机的干净、已提交 checkout 中生成（环境中已由密钥管理系统注入 `RELEASE_ATTESTATION_KEY`）：

```bash
bash scripts/check-all.sh --emit-attestation /secure/release-attestation.json
node scripts/release-attestation.mjs verify /secure/release-attestation.json "$(git rev-parse HEAD)"
# 仅传证明，不在命令参数、仓库或日志中携带密钥
scp /secure/release-attestation.json deploy@server:/secure/release-attestation.json
```

服务器部署 env 必须设置同一独立强随机 `RELEASE_ATTESTATION_KEY`（至少 32 字符，建议 `openssl rand -hex 32`），不得与 `AUTH_SECRET` 相同；校验密钥只从部署 env 读取。验证机若已有 `AUTH_SECRET` 也会执行相等检查；无需为了比较而额外复制生产认证密钥。HMAC 的信任边界是持有密钥的验证机和服务器：任一持有者均能签发，因此只向可信发布身份授予读取权限。轮换时同步更新两端，再重新运行检查签发证明；旧证明立即失效，不做旧密钥静默回退。证明文件以 0600 原子写入，密钥及部署 env 保持限权。

```bash
export RELEASE_ATTESTATION_FILE=/secure/release-attestation.json
# 或每次显式指定 --attestation /secure/release-attestation.json
```

`--verify-sha` 仍只核对本机收据，不能生成证明；`--emit-attestation` 必须运行当次 live 检查，不能与 `--verify-sha` 或 `--plan` 合用。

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

全新环境也默认要求证明。只有明确授权首次初始化且无证明时，才可设置 `CONFIRM_BOOTSTRAP_WITHOUT_ATTESTATION=YES` 并使用 `--bootstrap --scope all`（可先加 `--plan-only` 预演）。它只接受三个规范服务均不存在、且精确 PostgreSQL 数据卷不存在的环境：先构建并固定两端镜像，再首次创建 PostgreSQL、验证就绪、备份新库，最后启动应用并建立完整版本记录。已有任一服务或数据卷时拒绝初始化，不能借此覆盖旧库或跳过旧 SQLite 切换流程。

首次采用本流程时没有环境基线，必须联合发布。此后分别从线上 frontend/backend 自己的 SHA 比较到目标 SHA：

- 某一端目录内的源文件、构建配置、依赖等变化，要求更新该端。
- 公共部署输入或未分类的运行输入变化，要求联合发布。部署环境文件变化也要求联合发布。
- 文档、CI、检查器和测试文件等无运行影响的变化可以不重建应用；显式 `all` 仍可执行完整应用重发。
- 指定单端但遗漏另一端的必要变化时失败关闭；不会静默忽略待发布的 API、权限或页面改动。
- 默认自动模式发现应用与部署输入均未变化时，只核对运行身份并留下记录，不重启容器。

这里的依赖判断是保守的文件影响分析，不是 API 语义兼容性的自动证明。目标 SHA 必须先完成整库门禁、独立评审及本地业务验收。后端接口变化必须兼容仍在使用的旧前端和已打开的浏览器页面；需要破坏性接口变更时，先增加兼容接口，再迁移调用方，最后单独评估旧接口退出。联合发布也不等于浏览器端同时更新。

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

本机门禁产出的 dist 用于该次代码验证；Mac 与发布 Linux 的平台/架构、Node 版本、原生依赖、基础镜像或前端 `VITE_*` 构建参数可能不同，不能直接复制到生产镜像并沿用本机收据。现有要求执行的容器构建与健康检查仍须完成。

当前仓库没有 `npm-shrinkwrap.json`；前后端 Dockerfile 在 `npm ci` 前仅复制 `package*.json`，尚不支持用 shrinkwrap 决定镜像依赖。门禁能识别 shrinkwrap 变化不代表容器已支持它。引入 shrinkwrap 前必须同步 Docker 构建输入契约并完成容器验证，避免本地按 shrinkwrap、镜像按 package-lock 安装不同依赖。

若后续实现同目标环境的“先构建验证、后晋升同一制品”，须同时绑定精确源码 SHA、锁文件与 Dockerfile/构建上下文、目标 OS/架构、基础镜像 digest、构建工具及参数指纹和最终不可变镜像 digest；敏感值不写入证明。权限、安全、UI、迁移/兼容和容器验证须对应这些制品与环境。晋升前再次核验身份、批准范围、空间、生产环境与线上基线，并保留后端备份、数据库健康、回滚证据和独立公网/业务验收。任一绑定输入变化或证明缺失/过期都应拒绝晋升并按相应阶段重新验证，不能用构建缓存绕过门槛。该路径尚未实现或实测提速。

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

本地、部署远端和服务器 checkout 的目标 SHA 仍须一致；混合部署时，未更新服务保留较早的源 SHA 是合法且必须如实记录的状态。验证记录复用遵循开发规范，单端发布不意味着跳过整库检查或相关业务验收。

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
