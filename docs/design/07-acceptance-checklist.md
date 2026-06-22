# Acceptance Checklist｜Claude Design 输出验收报告

> 对照 10 条验收项逐条核验，每条给出：判断标准 → 结论 → 证据（文件 + 章节 + 具体示例）。
> 结论图例：✅ 满足 ｜ ⚠️ 部分（注明边界）。

---

## 一、10 条验收项核验

| # | 验收项 | 判断标准 | 结论 | 证据（文件 · 章节 · 具体内容） |
|---|---|---|---|---|
| 1 | **是否具体** | 有明确 token / 组件 / 页面结构 | ✅ | `02` + `tokens.json` 给出带具体 hex/px 的命名 token（如 `color.status.warning.bg=#FDEBDA`）；`03` 定义 27 个组件；`04` 给 14 页结构；`06` 给 3 页 ASCII 布局树 + 栅格数值 |
| 2 | **是否可落地** | Codex 能照着实现 | ✅ | `component-props.ts` 为每个组件输出 TS interface（字段/类型/必填/默认/示例）；`08` 给 M0–M6 逐 TASK 任务 + DoD + lint 守卫；`06` 给每页 Codex 实现步骤 + backend seed JSON |
| 3 | **是否高信息密度** | 适合零售运营后台 | ✅ | `01 §4` 信息密度策略（三档密度、等宽数字、冻结列、降权元信息）；`02 §8` `tableDensity` compact rowHeight=32px；`06` 长表默认 compact |
| 4 | **是否覆盖状态** | loading/empty/error/no-permission 齐全 | ✅ | `03 §G` 四个占位组件 + `LoadingSkeleton`；`component-props.ts` `AsyncStateProps` 被所有数据组件继承；`04`/`06` 每页列出四态；`08 §10` 禁止省略四态（CI 检查） |
| 5 | **是否覆盖权限** | 角色按钮/字段差异 | ✅ | `01 §9` 权限表达规则（9 层、脱敏 `••••`、按钮隐藏/禁用）；`04` 每页"权限差异"段；`component-props.ts` `ActionItem.permission` + `Column.sensitive` + `requiredPermission` |
| 6 | **是否覆盖版本历史** | 成本/价格/报价 UI 规则 | ✅ | `01 §12` 版本历史表达规则（只增不改、当前置顶）；`03` `VersionTimeline`/`ChangeDiffPanel`；`component-props.ts` `VersionNode`；`06 §1/§2` 成本与报价版本时间线 |
| 7 | **是否覆盖表格** | DataTable 足够强 | ✅ | `01 §6` 表格原则；`03` DataTable（排序/筛选/列显隐/三档密度/冻结/批量/虚拟滚动/四态/脱敏列）；`component-props.ts` `DataTableProps<T>` + `Column<T>` |
| 8 | **是否覆盖抽屉** | 详情查看统一模式 | ✅ | `01 §7` 抽屉/弹窗/独立页判定规则；`03` `DetailDrawer`（width/level≤2/footerActions）；`06` 三页抽屉结构树；`component-props.ts` `DetailDrawerProps` |
| 9 | **是否覆盖图表** | 利润/趋势/瀑布有规范 | ✅ | `01 §14` 图表原则（类型受限、瀑布为一等公民）；`02 §9` `chart.waterfall` 专用色；`03`/`06` `ProfitWaterfall` 12 段；`component-props.ts` `WaterfallStep` |
| 10 | **是否有禁止事项** | 明确不允许乱写样式 | ✅ | `01 §15` 20 条反模式；`05 §7`/`08 §10` 禁止事项表（硬编码色/页面样式/绕过 DataTable/自造 StatusBadge/全站重构/省略四态）+ 每条对应 lint/CI 守卫 |

**总评：10/10 满足。**

---

## 二、文件结构对照（已对齐建议结构）

```text
docs/design/
├── 01-design-contract.md          ✅ 设计契约（16 节 + 20 反模式）
├── 02-design-tokens.md            ✅ Design Tokens（JSON + 说明）
├── 03-component-spec.md           ✅ 27 组件规范
├── 04-page-specs.md               ✅ 14 页 Page Specs
├── 05-codex-handoff.md            ✅ Codex 落地指南
├── 06-sample-page-specs.md        ✅ 3 样板页深化（含 Backend Seed Data）
├── 07-acceptance-checklist.md     ✅ 本验收报告
│
├── 08-codex-implementation-brief.md  ＋ Codex 可执行任务清单（M0–M6）
├── tokens.json                       ＋ 标准 theme JSON（前端直用）
└── component-props.ts                ＋ 组件 TS Props 规范
```
> `08` / `tokens.json` / `component-props.ts` 为超出建议清单的额外可落地产物，不影响 7 文件结构完整性。

---

## 三、关键覆盖点逐一举证（防止"看起来覆盖了"）

**状态全集（验收项 4 + PRD 要求）**：normal/active · success · pending · warning · danger · locked · disabled · archived 八态在 `tokens.json color.status.*` 均含 text/bg/dot/border 四值，并由 `component-props.ts StatusSemantic` 与 `03 businessStatusMap` 锁定语义→颜色唯一映射。

**权限差异（验收项 5）**：以利润看板为例——`06 §3.9` 列出 总监(全量+导出)/财务(抽查)/销售助理(下钻)/高层(只读+导出)/无字段权限(脱敏)，对应 `component-props.ts` 的 `sensitive` + `noPermission` + `requiredPermission` 字段。

**版本历史（验收项 6）**：`01 §12` 规定"版本只增不改、纠错走作废+新版本/调整记录、当前版本高亮置顶、任意金额可回溯命中版本"，在 `06 §1.10` 成本版本流程与 `§2.10` 报价覆盖流程中具体化。

**图表瀑布（验收项 9）**：`06 §3.11` 给出 12 段完整 `WaterfallStep` backend seed 数据（销售额→…→渠道贡献利润），`02 §9` 定义扣减红/小计深蓝灰/起止蓝专用色，`01 §14.3` 强制口径标签"≠ 财务净利润"。

**禁止事项可执行（验收项 10）**：`08 §10` 把每条禁止映射到具体守卫，例如"硬编码颜色 → lint 禁 `features/**` 裸 hex"、"绕过 DataTable → lint 禁 `<table`"、"省略四态 → CI 检查 story 覆盖"，不是口号。

---

## 四、已知边界与假设（透明声明）

落地前需业务方确认的 5 个 PRD 假设（详见首轮交付），均已在规范中按合理假设贯彻，不阻断实现：
1. 成本按发货时间命中，跨月归属发货月。
2. 渠道贡献利润挂"≠ 财务净利润"口径标签。
3. 多人业绩归属先按比例拆基数再各自套规则。
4. 报价唯一键 = (渠道, 达人/客户, 活动, Sales Unit)。
5. 无字段权限脱敏 `••••` 而非隐藏列。

> 这些是口径假设，不影响 UI/组件结构落地；若业务确认有别，仅需调整对应数据口径，组件契约不变。
