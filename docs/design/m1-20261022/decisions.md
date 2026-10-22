# M1 集中决策与边界记录

日期：2026-10-22。代码基线：main / b047b5a8a87fddeebf8d93378881568b3110086a。本文是决策清单，不是对未确认方案的执行授权。

## 已确认

- 用户明确批准D01/D03/D05/D06按目标契约推荐执行；当前执行限文档、目录、清单和基线，不改生产代码、依赖或锁定版本。
- D04仅勘误活UI_SYSTEM_CONTRACT.md；历史设计文档保留原始时间语境。
- 允许尝试启动Colima及隔离本地PostgreSQL、正式API合成数据与真实登录基线；不得动正式数据、推送或部署。收尾追加授权仅限指定文档的本地提交，不扩展到M2代码或依赖变更。
- D02先提出两案比较，推荐校正JSON至实际值；没有实施授权。详见目标契约D02小节，本轮没有改Token或测试。

## C08：真实旅程前必须确认的库名

现有AGENTS称隔离`cogentia-local`数据库；开发规范同时规定`COMPOSE_PROJECT_NAME=cogentia-local`，对账/UI/角色预览fixture硬要求`PGDATABASE=cogentia-reconciliation-local`。这两个名称分别作为环境身份和物理数据库名可以共存，但不能由执行者静默解释成已获批准。

| 选项 | 具体动作与影响 | 当前状态 |
|---|---|---|
| 推荐：沿用现成fixture物理库名 | 环境/Compose identity仍为cogentia-local；本任务独立容器和数据卷内使用cogentia-reconciliation-local。确认后在本次基线文档注明适用例外/解释，不改fixture、不连接旧业务库；保留合成样例数据 | 用户已确认采用 |
| 物理库名必须cogentia-local | 需要另行授权调整fixture安全断言及关联测试/预览账号入口；当前只文档范围不能执行 | 未选；用户已采用第一项 |
| 本轮只交付静态基线 | 接受本轮范围缩减；真实三维基线不执行，M1状态仍为未完成 | 未选；没有批准范围缩减 |

当前不请求任何生产代码或依赖变更授权。后续若遇到需要修改代码的新阻塞，记录并交付，不零散追加确认问题。

## 环境尝试的阶段性结果

- `colima start default`在沙箱中因写配置被拒；按已有授权申请运行权限后执行`colima start default --activate=false`成功。
- Docker daemon版本29.2.1，socket恢复。本任务未切换全局Docker context。
- 启动现有VM后，部分既有容器按restart策略自动恢复，包括旧cogentia-local PostgreSQL/backend/frontend；这些不自动成为本任务可复用资源，必须核对版本、配置、归属，未经核实不写入、不停止。
- 用户已确认C08推荐项：继续创建本任务独立容器/数据卷内的cogentia-reconciliation-local并沿用现成fixture。具体过程见runtime.md。
