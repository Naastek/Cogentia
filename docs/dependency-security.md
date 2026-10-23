# 依赖安全维护

依赖升级继续执行三域完整审计、统一门禁、容器构建及真实本地验收，不省略开发依赖或降低漏洞等级门槛。

## Nx 的 Undici 临时约束

2026-10-23，根目录更新到 Nx 23.3.0 后，旧的 `follow-redirects` 依赖链已移除，但 Nx 精确依赖 Undici 7.29.0。该版本仍受 WebSocket 非请求子协议导致拒绝服务等安全公告影响，修复版本为 7.29.1。

- **范围**：仅 `overrides.nx.undici = "7.29.1"`，不改变业务依赖或其他包的解析。
- **必要性**：当日 npm registry 中 Nx 23 的最新稳定版本为 23.3.0；最新稳定 Nx 24.0.0 也精确依赖 Undici 7.29.0。直接升级 Nx 尚不能消除该传递依赖漏洞，因此采用同一 Undici 主版本的补丁覆盖。
- **兼容性**：Undici 7.29.1 要求 Node >=20.18.1，当前项目 CI 与应用构建镜像使用 Node 24；仍须通过真实 Nx 编排和完整门禁，不以版本满足代替运行验证。
- **退出条件**：Nx 稳定版直接依赖不受影响的 Undici，且移除此 override 后，锁文件内的实际依赖树、三域审计、脚本回归及完整门禁均通过时移除。
- **回归**：`scripts/dependency-security-regressions.test.mjs` 对本次相关依赖运行安全行为检查；当次原始审计保存在发布证据目录，不提交含机器状态的门禁收据。

依据：[Undici 7.29.1](https://github.com/nodejs/undici/releases/tag/v7.29.1)、[非请求 WebSocket 子协议拒绝服务公告](https://github.com/nodejs/undici/security/advisories/GHSA-rfgv-xxqx-mfg5)。其他既有 overrides 的理由与生命周期不因本次更新而改变。
