# M1 公共组件与调用方静态目录

> 代码基线：`b047b5a8a87fddeebf8d93378881568b3110086a`，扫描日期 2026-10-22。成熟度统一为 **implemented / evidence-pending**。这是静态源码目录；不代表测试通过、页面可达或浏览器验收完成。

## 范围与读法

从 `frontend/src/design-system/index.ts` 的 TypeScript 公共模块符号展开跨 barrel 导出，共 **291** 项，包含组件、页面模式、基础 Token、Icons 命名空间、公共类型、函数和 Adapter 接口。`components.json.exports[].productionCallers` 给出“导出 → 直接源码引用”，`components.json.callers[].imports` 给出“调用文件 → 公共导出”。两侧记录同一静态引用；`import-only` 表示导入后未发现直接标识符引用。

本次读取 `frontend/tsconfig.app.json` 与现有 TypeScript compiler API，按根模块公开符号、别名解析、类型/值、import/re-export、JSX 与命名空间成员引用建立关联。生产引用 4061 处，分布在 80 个文件；它们不是运行时实例数或路由覆盖率。未找到直接生产引用的 196 项仅标“未检出”，**不据此建议删除**；动态/计算属性、间接组合、外部消费者和构建时调用仍需另查。静态无法展开的引用见 JSON 的 `unresolved`（0 项）。

测试入口只有测试源码直接导入或解析到同一导出符号并引用时才关联，记为 `source-linked-candidate`；共 872 处候选引用。没有源码关联则为 `unlinked`。文件名相似不算覆盖证据；这里未运行测试，也未审阅断言质量。真实浏览器、角色、合成数据样例均未验证。

所有条目均有责任角色，实名认领状态为待定；状态全集、公共扩展点和合成数据最小样例需按契约与真实任务逐项补证。非组件 API 的独立渲染状态为 N/A，理由逐条写在 JSON。当前未标记弃用，替代与退出为 N/A，不能由零引用推断弃用。

## 分层数量

| 逻辑层 | 公共导出 | 有直接生产引用 | 有源码关联测试候选 |
|---|---:|---:|---:|
| Design System Components | 111 | 43 | 44 |
| Design System Components / layout | 31 | 9 | 9 |
| Foundations / Icons | 3 | 1 | 0 |
| Foundations / tokens | 8 | 3 | 1 |
| Interaction Infrastructure | 71 | 13 | 20 |
| Page Patterns | 16 | 5 | 5 |
| UI Primitives | 51 | 21 | 18 |

## API 形态与逐项公共出口

**291 是公共符号数，不是组件数。** 分类来自 TypeScript 符号形态、声明文件及命名启发式；可渲染类仍是候选，需审阅 JSX/DOM。函数、Hook、Store/对象、Token/配置、图标命名空间和纯类型分别记录契约状态、样例及测试关注点，不能套用组件的交互状态。

| API 形态 | 符号数 |
|---|---:|
| pure-type | 157 |
| runtime-function | 34 |
| runtime-store-or-service-object | 3 |
| react-component-or-pattern-candidate | 79 |
| react-context-object | 2 |
| token-or-config-object | 3 |
| icon-namespace | 1 |
| configuration-or-constant | 6 |
| runtime-hook | 6 |

以下逐项表只展示文件级数量与证据状态。逐次引用行号、别名、JSX/类型区分、类别判据、契约状态/样例/测试关注点及调用方反向表见 [components.json](components.json)。JSON 另将可直接按名字匹配的 `ds-<kebab-case>` 类挂接列为 `cssHookCandidates`，共 14 个出口有候选；名称匹配不证明实现 DOM 归属，其余未关联也不证明没有 CSS 影响。反向 CSS 类索引见 [styles.json](styles.json) 的 `byDsClass`。

| ID | 公共符号 | API 形态 | 逻辑层 | 实现位置 | 生产文件 | 测试入口 |
|---|---|---|---|---|---:|---|
| DS-001 | `AccessContext` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/accessPolicy.ts:14](../../../frontend/src/design-system/layout/Sidebar/accessPolicy.ts#L14) | 0 | 未关联 |
| DS-002 | `AccessDecision` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/accessPolicy.ts:8](../../../frontend/src/design-system/layout/Sidebar/accessPolicy.ts#L8) | 1 | 未关联 |
| DS-003 | `AccessReason` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/accessPolicy.ts:6](../../../frontend/src/design-system/layout/Sidebar/accessPolicy.ts#L6) | 0 | 未关联 |
| DS-004 | `acknowledge` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:55](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L55) | 0 | 未关联 |
| DS-005 | `acknowledgement` | runtime-store-or-service-object | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:121](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L121) | 5 | 1 个源码候选 |
| DS-006 | `AcknowledgementDialog` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementDialog.tsx:25](../../../frontend/src/design-system/overlays/AcknowledgementDialog.tsx#L25) | 0 | 未关联 |
| DS-007 | `AcknowledgementDialogProps` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementDialog.tsx:7](../../../frontend/src/design-system/overlays/AcknowledgementDialog.tsx#L7) | 0 | 未关联 |
| DS-008 | `AcknowledgementHandle` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:22](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L22) | 0 | 未关联 |
| DS-009 | `AcknowledgementInput` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:7](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L7) | 0 | 未关联 |
| DS-010 | `AcknowledgementReason` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:5](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L5) | 0 | 未关联 |
| DS-011 | `AcknowledgementRecord` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:17](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L17) | 0 | 未关联 |
| DS-012 | `AcknowledgementTone` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:4](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L4) | 0 | 未关联 |
| DS-013 | `ActionGroup` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/ActionGroup/Component.tsx:7](../../../frontend/src/design-system/components/ActionGroup/Component.tsx#L7) | 10 | 1 个源码候选 |
| DS-014 | `ActionGroupAlign` | pure-type | Design System Components | [frontend/src/design-system/components/ActionGroup/types.ts:3](../../../frontend/src/design-system/components/ActionGroup/types.ts#L3) | 0 | 未关联 |
| DS-015 | `ActionGroupProps` | pure-type | Design System Components | [frontend/src/design-system/components/ActionGroup/types.ts:5](../../../frontend/src/design-system/components/ActionGroup/types.ts#L5) | 0 | 未关联 |
| DS-016 | `AnalyticsPagePattern` | react-component-or-pattern-candidate | Page Patterns | [frontend/src/design-system/patterns/AnalyticsPagePattern.tsx:5](../../../frontend/src/design-system/patterns/AnalyticsPagePattern.tsx#L5) | 1 | 1 个源码候选 |
| DS-017 | `AnalyticsPagePatternProps` | pure-type | Page Patterns | [frontend/src/design-system/patterns/types.ts:45](../../../frontend/src/design-system/patterns/types.ts#L45) | 0 | 未关联 |
| DS-018 | `AppNavigationAdapter` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/AppShell/AppNavigation.ts:3](../../../frontend/src/design-system/layout/AppShell/AppNavigation.ts#L3) | 0 | 未关联 |
| DS-019 | `AppNavigationContext` | react-context-object | Design System Components / layout | [frontend/src/design-system/layout/AppShell/AppNavigation.ts:13](../../../frontend/src/design-system/layout/AppShell/AppNavigation.ts#L13) | 0 | 未关联 |
| DS-020 | `AppNavigationProvider` | react-component-or-pattern-candidate | Design System Components / layout | [frontend/src/design-system/layout/AppShell/AppNavigationProvider.tsx:4](../../../frontend/src/design-system/layout/AppShell/AppNavigationProvider.tsx#L4) | 1 | 2 个源码候选 |
| DS-021 | `AppShell` | react-component-or-pattern-candidate | Design System Components / layout | [frontend/src/design-system/layout/AppShell/Component.tsx:109](../../../frontend/src/design-system/layout/AppShell/Component.tsx#L109) | 22 | 2 个源码候选 |
| DS-022 | `AppShellProps` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/AppShell/types.ts:12](../../../frontend/src/design-system/layout/AppShell/types.ts#L12) | 0 | 未关联 |
| DS-023 | `AuditEntry` | pure-type | Design System Components | [frontend/src/design-system/components/AuditLogTimeline/types.ts:1](../../../frontend/src/design-system/components/AuditLogTimeline/types.ts#L1) | 2 | 未关联 |
| DS-024 | `AuditLogTimeline` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/AuditLogTimeline/Component.tsx:13](../../../frontend/src/design-system/components/AuditLogTimeline/Component.tsx#L13) | 2 | 1 个源码候选 |
| DS-025 | `AuditLogTimelineProps` | pure-type | Design System Components | [frontend/src/design-system/components/AuditLogTimeline/types.ts:12](../../../frontend/src/design-system/components/AuditLogTimeline/types.ts#L12) | 0 | 未关联 |
| DS-026 | `businessStatusMap` | token-or-config-object | Foundations / tokens | [frontend/src/design-system/tokens/status-map.ts:3](../../../frontend/src/design-system/tokens/status-map.ts#L3) | 1 | 未关联 |
| DS-027 | `Button` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/Button/Component.tsx:20](../../../frontend/src/design-system/primitives/Button/Component.tsx#L20) | 59 | 3 个源码候选 |
| DS-028 | `ButtonLink` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/Button/Component.tsx:10](../../../frontend/src/design-system/primitives/Button/Component.tsx#L10) | 4 | 1 个源码候选 |
| DS-029 | `ButtonLinkProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Button/types.ts:14](../../../frontend/src/design-system/primitives/Button/types.ts#L14) | 0 | 未关联 |
| DS-030 | `ButtonProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Button/types.ts:5](../../../frontend/src/design-system/primitives/Button/types.ts#L5) | 0 | 未关联 |
| DS-031 | `ButtonVariant` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Button/types.ts:3](../../../frontend/src/design-system/primitives/Button/types.ts#L3) | 0 | 未关联 |
| DS-032 | `CalendarDatePickerProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/DatePicker/types.ts:67](../../../frontend/src/design-system/primitives/DatePicker/types.ts#L67) | 0 | 未关联 |
| DS-033 | `canUseRoleGate` | runtime-function | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/roleGate.ts:3](../../../frontend/src/design-system/layout/Sidebar/roleGate.ts#L3) | 0 | 未关联 |
| DS-034 | `canUseVisiblePage` | runtime-function | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/navVisibility.ts:41](../../../frontend/src/design-system/layout/Sidebar/navVisibility.ts#L41) | 0 | 1 个源码候选 |
| DS-035 | `ChangeDiffPanel` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/ChangeDiffPanel/Component.tsx:20](../../../frontend/src/design-system/components/ChangeDiffPanel/Component.tsx#L20) | 1 | 未关联 |
| DS-036 | `ChangeDiffPanelProps` | pure-type | Design System Components | [frontend/src/design-system/components/ChangeDiffPanel/types.ts:9](../../../frontend/src/design-system/components/ChangeDiffPanel/types.ts#L9) | 0 | 未关联 |
| DS-037 | `ChartClickEvent` | pure-type | Design System Components | [frontend/src/design-system/components/EChart/types.ts:24](../../../frontend/src/design-system/components/EChart/types.ts#L24) | 3 | 未关联 |
| DS-038 | `ChartOption` | pure-type | Design System Components | [frontend/src/design-system/components/EChart/types.ts:23](../../../frontend/src/design-system/components/EChart/types.ts#L23) | 0 | 未关联 |
| DS-039 | `ChartTheme` | pure-type | Design System Components | [frontend/src/design-system/components/EChart/types.ts:3](../../../frontend/src/design-system/components/EChart/types.ts#L3) | 6 | 4 个源码候选 |
| DS-040 | `Checkbox` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/Checkbox/Component.tsx:4](../../../frontend/src/design-system/primitives/Checkbox/Component.tsx#L4) | 14 | 1 个源码候选 |
| DS-041 | `CheckboxProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Checkbox/types.ts:3](../../../frontend/src/design-system/primitives/Checkbox/types.ts#L3) | 0 | 未关联 |
| DS-042 | `Chip` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/Chip/Component.tsx:7](../../../frontend/src/design-system/primitives/Chip/Component.tsx#L7) | 0 | 1 个源码候选 |
| DS-043 | `ChipProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Chip/types.ts:3](../../../frontend/src/design-system/primitives/Chip/types.ts#L3) | 0 | 未关联 |
| DS-044 | `Column` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:4](../../../frontend/src/design-system/components/DataTable/types.ts#L4) | 35 | 4 个源码候选 |
| DS-045 | `columnKeysForGroup` | runtime-function | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:133](../../../frontend/src/design-system/components/DataTable/types.ts#L133) | 0 | 未关联 |
| DS-046 | `Combobox` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/Combobox/Component.tsx:29](../../../frontend/src/design-system/components/Combobox/Component.tsx#L29) | 3 | 2 个源码候选 |
| DS-047 | `ComboboxOption` | pure-type | Design System Components | [frontend/src/design-system/components/Combobox/types.ts:3](../../../frontend/src/design-system/components/Combobox/types.ts#L3) | 0 | 未关联 |
| DS-048 | `ComboboxProps` | pure-type | Design System Components | [frontend/src/design-system/components/Combobox/types.ts:8](../../../frontend/src/design-system/components/Combobox/types.ts#L8) | 0 | 未关联 |
| DS-049 | `ConfirmDialog` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/ConfirmDialog/Component.tsx:7](../../../frontend/src/design-system/components/ConfirmDialog/Component.tsx#L7) | 21 | 2 个源码候选 |
| DS-050 | `ConfirmDialogProps` | pure-type | Design System Components | [frontend/src/design-system/components/ConfirmDialog/types.ts:1](../../../frontend/src/design-system/components/ConfirmDialog/types.ts#L1) | 0 | 未关联 |
| DS-051 | `ContextNote` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/ContextNote/Component.tsx:5](../../../frontend/src/design-system/components/ContextNote/Component.tsx#L5) | 21 | 1 个源码候选 |
| DS-052 | `ContextNoteProps` | pure-type | Design System Components | [frontend/src/design-system/components/ContextNote/types.ts:3](../../../frontend/src/design-system/components/ContextNote/types.ts#L3) | 0 | 未关联 |
| DS-053 | `Crumb` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/PageHeader/types.ts:4](../../../frontend/src/design-system/layout/PageHeader/types.ts#L4) | 0 | 未关联 |
| DS-054 | `DataTable` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/DataTable/Component.tsx:1057](../../../frontend/src/design-system/components/DataTable/Component.tsx#L1057) | 35 | 4 个源码候选 |
| DS-055 | `DataTableBuiltInView` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:240](../../../frontend/src/design-system/components/DataTable/types.ts#L240) | 2 | 未关联 |
| DS-056 | `DataTableDateRange` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:210](../../../frontend/src/design-system/components/DataTable/types.ts#L210) | 0 | 未关联 |
| DS-057 | `DataTableExportPayload` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:231](../../../frontend/src/design-system/components/DataTable/types.ts#L231) | 0 | 未关联 |
| DS-058 | `DataTableFilterDef` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:215](../../../frontend/src/design-system/components/DataTable/types.ts#L215) | 0 | 1 个源码候选 |
| DS-059 | `DataTableFilterValue` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:208](../../../frontend/src/design-system/components/DataTable/types.ts#L208) | 0 | 1 个源码候选 |
| DS-060 | `DataTableLayout` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:199](../../../frontend/src/design-system/components/DataTable/types.ts#L199) | 0 | 未关联 |
| DS-061 | `DataTableProps` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:258](../../../frontend/src/design-system/components/DataTable/types.ts#L258) | 0 | 未关联 |
| DS-062 | `DataTableRowActivationEvent` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:237](../../../frontend/src/design-system/components/DataTable/types.ts#L237) | 1 | 未关联 |
| DS-063 | `DataTableRowPopup` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:238](../../../frontend/src/design-system/components/DataTable/types.ts#L238) | 0 | 未关联 |
| DS-064 | `DataTableSavedViewsConfig` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:254](../../../frontend/src/design-system/components/DataTable/types.ts#L254) | 0 | 未关联 |
| DS-065 | `DatePicker` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/DatePicker/Component.tsx:217](../../../frontend/src/design-system/primitives/DatePicker/Component.tsx#L217) | 24 | 2 个源码候选 |
| DS-066 | `DatePickerDateProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/DatePicker/types.ts:26](../../../frontend/src/design-system/primitives/DatePicker/types.ts#L26) | 0 | 未关联 |
| DS-067 | `DatePickerMode` | pure-type | UI Primitives | [frontend/src/design-system/primitives/DatePicker/types.ts:3](../../../frontend/src/design-system/primitives/DatePicker/types.ts#L3) | 0 | 未关联 |
| DS-068 | `DatePickerMonthProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/DatePicker/types.ts:34](../../../frontend/src/design-system/primitives/DatePicker/types.ts#L34) | 0 | 未关联 |
| DS-069 | `DatePickerProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/DatePicker/types.ts:68](../../../frontend/src/design-system/primitives/DatePicker/types.ts#L68) | 0 | 未关联 |
| DS-070 | `DatePickerRangeProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/DatePicker/types.ts:42](../../../frontend/src/design-system/primitives/DatePicker/types.ts#L42) | 0 | 未关联 |
| DS-071 | `DatePickerTimeProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/DatePicker/types.ts:62](../../../frontend/src/design-system/primitives/DatePicker/types.ts#L62) | 0 | 未关联 |
| DS-072 | `DateRangePrecision` | pure-type | UI Primitives | [frontend/src/design-system/primitives/DatePicker/types.ts:5](../../../frontend/src/design-system/primitives/DatePicker/types.ts#L5) | 1 | 未关联 |
| DS-073 | `DateRangeValue` | pure-type | UI Primitives | [frontend/src/design-system/primitives/DatePicker/types.ts:7](../../../frontend/src/design-system/primitives/DatePicker/types.ts#L7) | 2 | 未关联 |
| DS-074 | `DateText` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/DateText/Component.tsx:56](../../../frontend/src/design-system/primitives/DateText/Component.tsx#L56) | 12 | 1 个源码候选 |
| DS-075 | `DateTextProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/DateText/types.ts:1](../../../frontend/src/design-system/primitives/DateText/types.ts#L1) | 0 | 未关联 |
| DS-076 | `DesignTokens` | pure-type | Foundations / tokens | [frontend/src/design-system/tokens/tokens.ts:28](../../../frontend/src/design-system/tokens/tokens.ts#L28) | 0 | 未关联 |
| DS-077 | `DetailDrawer` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/DetailDrawer/Component.tsx:12](../../../frontend/src/design-system/components/DetailDrawer/Component.tsx#L12) | 27 | 2 个源码候选 |
| DS-078 | `DetailDrawerProps` | pure-type | Design System Components | [frontend/src/design-system/components/DetailDrawer/types.ts:3](../../../frontend/src/design-system/components/DetailDrawer/types.ts#L3) | 0 | 未关联 |
| DS-079 | `DevelopmentStage` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/types.ts:1](../../../frontend/src/design-system/layout/Sidebar/types.ts#L1) | 0 | 未关联 |
| DS-080 | `DiffRow` | pure-type | Design System Components | [frontend/src/design-system/components/ChangeDiffPanel/types.ts:1](../../../frontend/src/design-system/components/ChangeDiffPanel/types.ts#L1) | 0 | 未关联 |
| DS-081 | `Disclosure` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/Disclosure/Component.tsx:11](../../../frontend/src/design-system/components/Disclosure/Component.tsx#L11) | 12 | 1 个源码候选 |
| DS-082 | `DisclosureProps` | pure-type | Design System Components | [frontend/src/design-system/components/Disclosure/types.ts:3](../../../frontend/src/design-system/components/Disclosure/types.ts#L3) | 0 | 未关联 |
| DS-083 | `dismissAcknowledgement` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:88](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L88) | 0 | 未关联 |
| DS-084 | `dismissAllNotifications` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:189](../../../frontend/src/design-system/overlays/NotificationStore.ts#L189) | 0 | 未关联 |
| DS-085 | `dismissNotification` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:172](../../../frontend/src/design-system/overlays/NotificationStore.ts#L172) | 0 | 未关联 |
| DS-086 | `displayStatus` | runtime-function | Foundations / tokens | [frontend/src/design-system/tokens/status-map.ts:130](../../../frontend/src/design-system/tokens/status-map.ts#L130) | 0 | 未关联 |
| DS-087 | `Drawer` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/Drawer.tsx:19](../../../frontend/src/design-system/overlays/Drawer.tsx#L19) | 0 | 1 个源码候选 |
| DS-088 | `DrawerProps` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/Drawer.tsx:8](../../../frontend/src/design-system/overlays/Drawer.tsx#L8) | 0 | 未关联 |
| DS-089 | `DropdownMenu` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/DropdownMenu.tsx:82](../../../frontend/src/design-system/overlays/DropdownMenu.tsx#L82) | 3 | 1 个源码候选 |
| DS-090 | `DropdownMenuProps` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/DropdownMenu.tsx:27](../../../frontend/src/design-system/overlays/DropdownMenu.tsx#L27) | 0 | 未关联 |
| DS-091 | `EChart` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/EChart/LazyChart.tsx:7](../../../frontend/src/design-system/components/EChart/LazyChart.tsx#L7) | 7 | 1 个源码候选 |
| DS-092 | `EChartProps` | pure-type | Design System Components | [frontend/src/design-system/components/EChart/types.ts:28](../../../frontend/src/design-system/components/EChart/types.ts#L28) | 0 | 2 个源码候选 |
| DS-093 | `EmptyState` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/EmptyState/Component.tsx:5](../../../frontend/src/design-system/components/EmptyState/Component.tsx#L5) | 18 | 1 个源码候选 |
| DS-094 | `EmptyStateProps` | pure-type | Design System Components | [frontend/src/design-system/components/EmptyState/types.ts:3](../../../frontend/src/design-system/components/EmptyState/types.ts#L3) | 0 | 未关联 |
| DS-095 | `ErrorState` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/ErrorState/Component.tsx:6](../../../frontend/src/design-system/components/ErrorState/Component.tsx#L6) | 36 | 1 个源码候选 |
| DS-096 | `ErrorStateProps` | pure-type | Design System Components | [frontend/src/design-system/components/ErrorState/types.ts:3](../../../frontend/src/design-system/components/ErrorState/types.ts#L3) | 0 | 未关联 |
| DS-097 | `FeedbackNotice` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/FeedbackNotice/Component.tsx:12](../../../frontend/src/design-system/components/FeedbackNotice/Component.tsx#L12) | 42 | 2 个源码候选 |
| DS-098 | `FeedbackNoticeProps` | pure-type | Design System Components | [frontend/src/design-system/components/FeedbackNotice/types.ts:4](../../../frontend/src/design-system/components/FeedbackNotice/types.ts#L4) | 0 | 未关联 |
| DS-099 | `FilePicker` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/FilePicker/Component.tsx:20](../../../frontend/src/design-system/components/FilePicker/Component.tsx#L20) | 11 | 2 个源码候选 |
| DS-100 | `FilePickerProps` | pure-type | Design System Components | [frontend/src/design-system/components/FilePicker/types.ts:4](../../../frontend/src/design-system/components/FilePicker/types.ts#L4) | 0 | 未关联 |
| DS-101 | `FilterBar` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/FilterBar/Component.tsx:147](../../../frontend/src/design-system/components/FilterBar/Component.tsx#L147) | 1 | 2 个源码候选 |
| DS-102 | `FilterBarProps` | pure-type | Design System Components | [frontend/src/design-system/components/FilterBar/types.ts:17](../../../frontend/src/design-system/components/FilterBar/types.ts#L17) | 2 | 未关联 |
| DS-103 | `FilterDef` | pure-type | Design System Components | [frontend/src/design-system/components/FilterBar/types.ts:1](../../../frontend/src/design-system/components/FilterBar/types.ts#L1) | 0 | 未关联 |
| DS-104 | `FloatingAnchorPoint` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/useFloatingLayer.ts:27](../../../frontend/src/design-system/overlays/useFloatingLayer.ts#L27) | 0 | 未关联 |
| DS-105 | `FloatingLayer` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/FloatingLayer.tsx:35](../../../frontend/src/design-system/overlays/FloatingLayer.tsx#L35) | 0 | 1 个源码候选 |
| DS-106 | `FloatingLayerProps` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/FloatingLayer.tsx:6](../../../frontend/src/design-system/overlays/FloatingLayer.tsx#L6) | 0 | 未关联 |
| DS-107 | `FloatingPlacement` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/useFloatingLayer.ts:3](../../../frontend/src/design-system/overlays/useFloatingLayer.ts#L3) | 0 | 未关联 |
| DS-108 | `FocusTrap` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/FocusTrap.tsx:42](../../../frontend/src/design-system/overlays/FocusTrap.tsx#L42) | 0 | 未关联 |
| DS-109 | `formatMoneyAmount` | runtime-function | UI Primitives | [frontend/src/design-system/primitives/MoneyText/format.ts:4](../../../frontend/src/design-system/primitives/MoneyText/format.ts#L4) | 1 | 未关联 |
| DS-110 | `FormField` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/FormField/Component.tsx:12](../../../frontend/src/design-system/primitives/FormField/Component.tsx#L12) | 40 | 3 个源码候选 |
| DS-111 | `FormFieldProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/FormField/types.ts:3](../../../frontend/src/design-system/primitives/FormField/types.ts#L3) | 0 | 未关联 |
| DS-112 | `FrozenColumnSelection` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:25](../../../frontend/src/design-system/components/DataTable/types.ts#L25) | 0 | 未关联 |
| DS-113 | `FrozenColumnSide` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:23](../../../frontend/src/design-system/components/DataTable/types.ts#L23) | 0 | 未关联 |
| DS-114 | `getAcknowledgements` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:108](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L108) | 0 | 未关联 |
| DS-115 | `getNotifications` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:216](../../../frontend/src/design-system/overlays/NotificationStore.ts#L216) | 0 | 17 个源码候选 |
| DS-116 | `getOperationButtonKind` | runtime-function | Design System Components | [frontend/src/design-system/components/OperationButton/utils.ts:3](../../../frontend/src/design-system/components/OperationButton/utils.ts#L3) | 0 | 未关联 |
| DS-117 | `GlobalFloatingAction` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/GlobalFloatingAction.tsx:39](../../../frontend/src/design-system/overlays/GlobalFloatingAction.tsx#L39) | 1 | 1 个源码候选 |
| DS-118 | `GlobalFloatingActionProps` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/GlobalFloatingAction.tsx:4](../../../frontend/src/design-system/overlays/GlobalFloatingAction.tsx#L4) | 0 | 未关联 |
| DS-119 | `HeaderAction` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/PageHeader/types.ts:9](../../../frontend/src/design-system/layout/PageHeader/types.ts#L9) | 0 | 未关联 |
| DS-120 | `IconComponent` | pure-type | Foundations / Icons | [frontend/src/design-system/icons/types.ts:21](../../../frontend/src/design-system/icons/types.ts#L21) | 0 | 未关联 |
| DS-121 | `IconProps` | pure-type | Foundations / Icons | [frontend/src/design-system/icons/types.ts:10](../../../frontend/src/design-system/icons/types.ts#L10) | 0 | 未关联 |
| DS-122 | `Icons` | icon-namespace | Foundations / Icons | [frontend/src/design-system/icons/index.ts:1](../../../frontend/src/design-system/icons/index.ts#L1) | 28 | 未关联 |
| DS-123 | `InfoTooltip` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/InfoTooltip/Component.tsx:29](../../../frontend/src/design-system/components/InfoTooltip/Component.tsx#L29) | 5 | 1 个源码候选 |
| DS-124 | `InfoTooltipProps` | pure-type | Design System Components | [frontend/src/design-system/components/InfoTooltip/types.ts:3](../../../frontend/src/design-system/components/InfoTooltip/types.ts#L3) | 0 | 未关联 |
| DS-125 | `Input` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/Input/Component.tsx:7](../../../frontend/src/design-system/primitives/Input/Component.tsx#L7) | 41 | 2 个源码候选 |
| DS-126 | `InputProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Input/types.ts:22](../../../frontend/src/design-system/primitives/Input/types.ts#L22) | 0 | 未关联 |
| DS-127 | `InputType` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Input/types.ts:3](../../../frontend/src/design-system/primitives/Input/types.ts#L3) | 0 | 未关联 |
| DS-128 | `isColumnHideable` | runtime-function | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:34](../../../frontend/src/design-system/components/DataTable/types.ts#L34) | 0 | 未关联 |
| DS-129 | `isColumnReorderable` | runtime-function | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:30](../../../frontend/src/design-system/components/DataTable/types.ts#L30) | 0 | 未关联 |
| DS-130 | `isReservedNavPage` | runtime-function | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/navVisibility.ts:24](../../../frontend/src/design-system/layout/Sidebar/navVisibility.ts#L24) | 0 | 未关联 |
| DS-131 | `KpiCard` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/KpiCard/Component.tsx:24](../../../frontend/src/design-system/components/KpiCard/Component.tsx#L24) | 13 | 5 个源码候选 |
| DS-132 | `KpiCardProps` | pure-type | Design System Components | [frontend/src/design-system/components/KpiCard/types.ts:3](../../../frontend/src/design-system/components/KpiCard/types.ts#L3) | 0 | 未关联 |
| DS-133 | `KpiGroup` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/KpiGroup/Component.tsx:8](../../../frontend/src/design-system/components/KpiGroup/Component.tsx#L8) | 5 | 2 个源码候选 |
| DS-134 | `KpiGroupProps` | pure-type | Design System Components | [frontend/src/design-system/components/KpiGroup/types.ts:3](../../../frontend/src/design-system/components/KpiGroup/types.ts#L3) | 0 | 未关联 |
| DS-135 | `ListPagePattern` | react-component-or-pattern-candidate | Page Patterns | [frontend/src/design-system/patterns/ListPagePattern.tsx:6](../../../frontend/src/design-system/patterns/ListPagePattern.tsx#L6) | 1 | 1 个源码候选 |
| DS-136 | `ListPagePatternProps` | pure-type | Page Patterns | [frontend/src/design-system/patterns/types.ts:35](../../../frontend/src/design-system/patterns/types.ts#L35) | 0 | 未关联 |
| DS-137 | `LoadingSkeleton` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/LoadingSkeleton/Component.tsx:3](../../../frontend/src/design-system/components/LoadingSkeleton/Component.tsx#L3) | 0 | 1 个源码候选 |
| DS-138 | `LoadingSkeletonProps` | pure-type | Design System Components | [frontend/src/design-system/components/LoadingSkeleton/types.ts:1](../../../frontend/src/design-system/components/LoadingSkeleton/types.ts#L1) | 0 | 未关联 |
| DS-139 | `LoadingState` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/LoadingState/Component.tsx:9](../../../frontend/src/design-system/components/LoadingState/Component.tsx#L9) | 46 | 1 个源码候选 |
| DS-140 | `LoadingStateProps` | pure-type | Design System Components | [frontend/src/design-system/components/LoadingState/types.ts:4](../../../frontend/src/design-system/components/LoadingState/types.ts#L4) | 0 | 未关联 |
| DS-141 | `Modal` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/Modal.tsx:22](../../../frontend/src/design-system/overlays/Modal.tsx#L22) | 15 | 2 个源码候选 |
| DS-142 | `ModalProps` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/Modal.tsx:8](../../../frontend/src/design-system/overlays/Modal.tsx#L8) | 0 | 未关联 |
| DS-143 | `MoneyText` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/MoneyText/Component.tsx:19](../../../frontend/src/design-system/primitives/MoneyText/Component.tsx#L19) | 21 | 1 个源码候选 |
| DS-144 | `MoneyTextProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/MoneyText/types.ts:1](../../../frontend/src/design-system/primitives/MoneyText/types.ts#L1) | 0 | 未关联 |
| DS-145 | `MOTION_DURATION_MS` | configuration-or-constant | Interaction Infrastructure | [frontend/src/design-system/overlays/motion.ts:1](../../../frontend/src/design-system/overlays/motion.ts#L1) | 0 | 未关联 |
| DS-146 | `MOTION_PRESETS` | configuration-or-constant | Interaction Infrastructure | [frontend/src/design-system/overlays/motion.ts:16](../../../frontend/src/design-system/overlays/motion.ts#L16) | 0 | 2 个源码候选 |
| DS-147 | `MotionPreset` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/motion.ts:14](../../../frontend/src/design-system/overlays/motion.ts#L14) | 0 | 未关联 |
| DS-148 | `MultiSelect` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/Select/Component.tsx:421](../../../frontend/src/design-system/primitives/Select/Component.tsx#L421) | 4 | 1 个源码候选 |
| DS-149 | `MultiSelectProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Select/types.ts:32](../../../frontend/src/design-system/primitives/Select/types.ts#L32) | 0 | 未关联 |
| DS-150 | `NavCenter` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/types.ts:18](../../../frontend/src/design-system/layout/Sidebar/types.ts#L18) | 1 | 1 个源码候选 |
| DS-151 | `NavPage` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/types.ts:10](../../../frontend/src/design-system/layout/Sidebar/types.ts#L10) | 0 | 未关联 |
| DS-152 | `navPageKey` | runtime-function | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/navVisibility.ts:20](../../../frontend/src/design-system/layout/Sidebar/navVisibility.ts#L20) | 0 | 未关联 |
| DS-153 | `NavPermissionGate` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/types.ts:4](../../../frontend/src/design-system/layout/Sidebar/types.ts#L4) | 0 | 未关联 |
| DS-154 | `NoPermissionState` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/NoPermissionState/Component.tsx:5](../../../frontend/src/design-system/components/NoPermissionState/Component.tsx#L5) | 11 | 1 个源码候选 |
| DS-155 | `NoPermissionStateProps` | pure-type | Design System Components | [frontend/src/design-system/components/NoPermissionState/types.ts:3](../../../frontend/src/design-system/components/NoPermissionState/types.ts#L3) | 0 | 未关联 |
| DS-156 | `normalizeColumnGroups` | runtime-function | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:108](../../../frontend/src/design-system/components/DataTable/types.ts#L108) | 0 | 未关联 |
| DS-157 | `normalizeColumnOrder` | runtime-function | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:76](../../../frontend/src/design-system/components/DataTable/types.ts#L76) | 0 | 1 个源码候选 |
| DS-158 | `normalizeFrozenColumns` | runtime-function | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:139](../../../frontend/src/design-system/components/DataTable/types.ts#L139) | 0 | 未关联 |
| DS-159 | `normalizeHiddenColumnKeys` | runtime-function | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:38](../../../frontend/src/design-system/components/DataTable/types.ts#L38) | 0 | 2 个源码候选 |
| DS-160 | `normalizePinnedColumns` | runtime-function | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:166](../../../frontend/src/design-system/components/DataTable/types.ts#L166) | 0 | 1 个源码候选 |
| DS-161 | `notification` | runtime-store-or-service-object | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:229](../../../frontend/src/design-system/overlays/NotificationStore.ts#L229) | 16 | 4 个源码候选 |
| DS-162 | `NotificationAction` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:5](../../../frontend/src/design-system/overlays/NotificationStore.ts#L5) | 1 | 未关联 |
| DS-163 | `NotificationHandle` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:36](../../../frontend/src/design-system/overlays/NotificationStore.ts#L36) | 2 | 未关联 |
| DS-164 | `NotificationInput` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:11](../../../frontend/src/design-system/overlays/NotificationStore.ts#L11) | 0 | 未关联 |
| DS-165 | `NotificationProvider` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationProvider.tsx:78](../../../frontend/src/design-system/overlays/NotificationProvider.tsx#L78) | 1 | 7 个源码候选 |
| DS-166 | `NotificationRecord` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:26](../../../frontend/src/design-system/overlays/NotificationStore.ts#L26) | 0 | 未关联 |
| DS-167 | `NotificationTone` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:3](../../../frontend/src/design-system/overlays/NotificationStore.ts#L3) | 0 | 未关联 |
| DS-168 | `NotificationUpdate` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:32](../../../frontend/src/design-system/overlays/NotificationStore.ts#L32) | 0 | 未关联 |
| DS-169 | `notify` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:124](../../../frontend/src/design-system/overlays/NotificationStore.ts#L124) | 0 | 1 个源码候选 |
| DS-170 | `ObjectDetailPagePattern` | react-component-or-pattern-candidate | Page Patterns | [frontend/src/design-system/patterns/ObjectDetailPagePattern.tsx:4](../../../frontend/src/design-system/patterns/ObjectDetailPagePattern.tsx#L4) | 1 | 1 个源码候选 |
| DS-171 | `ObjectDetailPagePatternProps` | pure-type | Page Patterns | [frontend/src/design-system/patterns/types.ts:41](../../../frontend/src/design-system/patterns/types.ts#L41) | 0 | 未关联 |
| DS-172 | `OperationButton` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/OperationButton/Component.tsx:29](../../../frontend/src/design-system/components/OperationButton/Component.tsx#L29) | 2 | 未关联 |
| DS-173 | `OperationButtonKind` | pure-type | Design System Components | [frontend/src/design-system/components/OperationButton/Component.tsx:4](../../../frontend/src/design-system/components/OperationButton/Component.tsx#L4) | 0 | 未关联 |
| DS-174 | `OperationButtonProps` | pure-type | Design System Components | [frontend/src/design-system/components/OperationButton/Component.tsx:22](../../../frontend/src/design-system/components/OperationButton/Component.tsx#L22) | 0 | 未关联 |
| DS-175 | `OperationButtonVariant` | pure-type | Design System Components | [frontend/src/design-system/components/OperationButton/Component.tsx:5](../../../frontend/src/design-system/components/OperationButton/Component.tsx#L5) | 0 | 未关联 |
| DS-176 | `OperationNotification` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/OperationNotification.tsx:18](../../../frontend/src/design-system/overlays/OperationNotification.tsx#L18) | 15 | 1 个源码候选 |
| DS-177 | `OperationNotificationProps` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/OperationNotification.tsx:4](../../../frontend/src/design-system/overlays/OperationNotification.tsx#L4) | 0 | 未关联 |
| DS-178 | `overlayManager` | runtime-store-or-service-object | Interaction Infrastructure | [frontend/src/design-system/overlays/OverlayManager.ts:55](../../../frontend/src/design-system/overlays/OverlayManager.ts#L55) | 0 | 未关联 |
| DS-179 | `PageHeader` | react-component-or-pattern-candidate | Design System Components / layout | [frontend/src/design-system/layout/PageHeader/Component.tsx:41](../../../frontend/src/design-system/layout/PageHeader/Component.tsx#L41) | 20 | 3 个源码候选 |
| DS-180 | `PageHeaderProps` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/PageHeader/types.ts:21](../../../frontend/src/design-system/layout/PageHeader/types.ts#L21) | 0 | 未关联 |
| DS-181 | `PagePatternBaseProps` | pure-type | Page Patterns | [frontend/src/design-system/patterns/types.ts:29](../../../frontend/src/design-system/patterns/types.ts#L29) | 0 | 未关联 |
| DS-182 | `PagePatternType` | pure-type | Page Patterns | [frontend/src/design-system/patterns/types.ts:6](../../../frontend/src/design-system/patterns/types.ts#L6) | 0 | 未关联 |
| DS-183 | `PageSection` | pure-type | Page Patterns | [frontend/src/design-system/patterns/types.ts:8](../../../frontend/src/design-system/patterns/types.ts#L8) | 0 | 未关联 |
| DS-184 | `Panel` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/Panel/Component.tsx:7](../../../frontend/src/design-system/primitives/Panel/Component.tsx#L7) | 1 | 1 个源码候选 |
| DS-185 | `PanelProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Panel/types.ts:3](../../../frontend/src/design-system/primitives/Panel/types.ts#L3) | 0 | 未关联 |
| DS-186 | `PercentText` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/PercentText/Component.tsx:16](../../../frontend/src/design-system/primitives/PercentText/Component.tsx#L16) | 7 | 1 个源码候选 |
| DS-187 | `PercentTextProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/PercentText/types.ts:1](../../../frontend/src/design-system/primitives/PercentText/types.ts#L1) | 0 | 未关联 |
| DS-188 | `Popover` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/Popover.tsx:70](../../../frontend/src/design-system/overlays/Popover.tsx#L70) | 4 | 2 个源码候选 |
| DS-189 | `PopoverProps` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/Popover.tsx:26](../../../frontend/src/design-system/overlays/Popover.tsx#L26) | 0 | 未关联 |
| DS-190 | `Portal` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/Portal.tsx:9](../../../frontend/src/design-system/overlays/Portal.tsx#L9) | 0 | 未关联 |
| DS-191 | `Presence` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/Presence.tsx:9](../../../frontend/src/design-system/overlays/Presence.tsx#L9) | 0 | 未关联 |
| DS-192 | `PresenceOptions` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/usePresence.ts:7](../../../frontend/src/design-system/overlays/usePresence.ts#L7) | 0 | 未关联 |
| DS-193 | `PresenceState` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/usePresence.ts:5](../../../frontend/src/design-system/overlays/usePresence.ts#L5) | 0 | 未关联 |
| DS-194 | `Progress` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/Progress/Component.tsx:11](../../../frontend/src/design-system/components/Progress/Component.tsx#L11) | 0 | 1 个源码候选 |
| DS-195 | `ProgressProps` | pure-type | Design System Components | [frontend/src/design-system/components/Progress/types.ts:3](../../../frontend/src/design-system/components/Progress/types.ts#L3) | 0 | 未关联 |
| DS-196 | `PromptDialog` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/PromptDialog/Component.tsx:14](../../../frontend/src/design-system/components/PromptDialog/Component.tsx#L14) | 2 | 1 个源码候选 |
| DS-197 | `PromptDialogProps` | pure-type | Design System Components | [frontend/src/design-system/components/PromptDialog/types.ts:1](../../../frontend/src/design-system/components/PromptDialog/types.ts#L1) | 0 | 未关联 |
| DS-198 | `QuantityText` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/QuantityText/Component.tsx:3](../../../frontend/src/design-system/primitives/QuantityText/Component.tsx#L3) | 8 | 1 个源码候选 |
| DS-199 | `QuantityTextProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/QuantityText/types.ts:1](../../../frontend/src/design-system/primitives/QuantityText/types.ts#L1) | 0 | 未关联 |
| DS-200 | `RatioText` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/RatioText/Component.tsx:3](../../../frontend/src/design-system/primitives/RatioText/Component.tsx#L3) | 1 | 1 个源码候选 |
| DS-201 | `RatioTextProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/RatioText/types.ts:1](../../../frontend/src/design-system/primitives/RatioText/types.ts#L1) | 0 | 未关联 |
| DS-202 | `registerChartMap` | runtime-function | Design System Components | [frontend/src/design-system/components/EChart/mapRegistry.ts:8](../../../frontend/src/design-system/components/EChart/mapRegistry.ts#L8) | 1 | 未关联 |
| DS-203 | `ReleaseStatus` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/types.ts:2](../../../frontend/src/design-system/layout/Sidebar/types.ts#L2) | 1 | 未关联 |
| DS-204 | `removeAcknowledgement` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:96](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L96) | 0 | 未关联 |
| DS-205 | `removeNotification` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:199](../../../frontend/src/design-system/overlays/NotificationStore.ts#L199) | 0 | 未关联 |
| DS-206 | `reservedCenters` | configuration-or-constant | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/reservedCenters.ts:7](../../../frontend/src/design-system/layout/Sidebar/reservedCenters.ts#L7) | 1 | 1 个源码候选 |
| DS-207 | `resetAcknowledgementsForTests` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:112](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L112) | 0 | 2 个源码候选 |
| DS-208 | `resetNotificationsForTests` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:221](../../../frontend/src/design-system/overlays/NotificationStore.ts#L221) | 0 | 20 个源码候选 |
| DS-209 | `resolveAccessDecision` | runtime-function | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/accessPolicy.ts:29](../../../frontend/src/design-system/layout/Sidebar/accessPolicy.ts#L29) | 3 | 1 个源码候选 |
| DS-210 | `resolveStatus` | runtime-function | Foundations / tokens | [frontend/src/design-system/tokens/status-map.ts:114](../../../frontend/src/design-system/tokens/status-map.ts#L114) | 1 | 1 个源码候选 |
| DS-211 | `roleManagementPageKey` | configuration-or-constant | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/navVisibility.ts:15](../../../frontend/src/design-system/layout/Sidebar/navVisibility.ts#L15) | 0 | 未关联 |
| DS-212 | `SavedTableView` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts:8](../../../frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts#L8) | 0 | 1 个源码候选 |
| DS-213 | `SavedTableViewList` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts:19](../../../frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts#L19) | 0 | 未关联 |
| DS-214 | `SavedTableViewScope` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts:6](../../../frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts#L6) | 0 | 未关联 |
| DS-215 | `SavedView` | pure-type | Design System Components | [frontend/src/design-system/components/FilterBar/types.ts:11](../../../frontend/src/design-system/components/FilterBar/types.ts#L11) | 0 | 未关联 |
| DS-216 | `SaveTableViewInput` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts:25](../../../frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts#L25) | 0 | 未关联 |
| DS-217 | `ScrollbarsProvider` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/scrollbars/ScrollbarsProvider.tsx:5](../../../frontend/src/design-system/scrollbars/ScrollbarsProvider.tsx#L5) | 1 | 未关联 |
| DS-218 | `SectionHeader` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/SectionHeader/Component.tsx:5](../../../frontend/src/design-system/components/SectionHeader/Component.tsx#L5) | 28 | 1 个源码候选 |
| DS-219 | `SectionHeaderProps` | pure-type | Design System Components | [frontend/src/design-system/components/SectionHeader/types.ts:3](../../../frontend/src/design-system/components/SectionHeader/types.ts#L3) | 0 | 未关联 |
| DS-220 | `SectionNav` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/SectionNav/Component.tsx:8](../../../frontend/src/design-system/components/SectionNav/Component.tsx#L8) | 2 | 1 个源码候选 |
| DS-221 | `SectionNavItem` | pure-type | Design System Components | [frontend/src/design-system/components/SectionNav/types.ts:3](../../../frontend/src/design-system/components/SectionNav/types.ts#L3) | 0 | 未关联 |
| DS-222 | `SectionNavProps` | pure-type | Design System Components | [frontend/src/design-system/components/SectionNav/types.ts:12](../../../frontend/src/design-system/components/SectionNav/types.ts#L12) | 0 | 未关联 |
| DS-223 | `SegmentedControl` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/SegmentedControl/Component.tsx:8](../../../frontend/src/design-system/primitives/SegmentedControl/Component.tsx#L8) | 11 | 1 个源码候选 |
| DS-224 | `SegmentedControlOption` | pure-type | UI Primitives | [frontend/src/design-system/primitives/SegmentedControl/types.ts:3](../../../frontend/src/design-system/primitives/SegmentedControl/types.ts#L3) | 0 | 未关联 |
| DS-225 | `SegmentedControlProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/SegmentedControl/types.ts:9](../../../frontend/src/design-system/primitives/SegmentedControl/types.ts#L9) | 0 | 未关联 |
| DS-226 | `Select` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/Select/Component.tsx:160](../../../frontend/src/design-system/primitives/Select/Component.tsx#L160) | 36 | 1 个源码候选 |
| DS-227 | `SelectionState` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:226](../../../frontend/src/design-system/components/DataTable/types.ts#L226) | 0 | 未关联 |
| DS-228 | `SelectOption` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Select/types.ts:3](../../../frontend/src/design-system/primitives/Select/types.ts#L3) | 0 | 未关联 |
| DS-229 | `SelectProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Select/types.ts:11](../../../frontend/src/design-system/primitives/Select/types.ts#L11) | 0 | 未关联 |
| DS-230 | `SettingsNavigationItem` | pure-type | Page Patterns | [frontend/src/design-system/patterns/types.ts:22](../../../frontend/src/design-system/patterns/types.ts#L22) | 0 | 未关联 |
| DS-231 | `SettingsPagePattern` | react-component-or-pattern-candidate | Page Patterns | [frontend/src/design-system/patterns/SettingsPagePattern.tsx:5](../../../frontend/src/design-system/patterns/SettingsPagePattern.tsx#L5) | 1 | 1 个源码候选 |
| DS-232 | `SettingsPagePatternProps` | pure-type | Page Patterns | [frontend/src/design-system/patterns/types.ts:58](../../../frontend/src/design-system/patterns/types.ts#L58) | 0 | 未关联 |
| DS-233 | `showToast` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/ToastStore.ts:18](../../../frontend/src/design-system/overlays/ToastStore.ts#L18) | 0 | 未关联 |
| DS-234 | `Sidebar` | react-component-or-pattern-candidate | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/Component.tsx:87](../../../frontend/src/design-system/layout/Sidebar/Component.tsx#L87) | 0 | 1 个源码候选 |
| DS-235 | `SidebarProps` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/types.ts:28](../../../frontend/src/design-system/layout/Sidebar/types.ts#L28) | 0 | 1 个源码候选 |
| DS-236 | `SortState` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:194](../../../frontend/src/design-system/components/DataTable/types.ts#L194) | 5 | 未关联 |
| DS-237 | `standardDataTableTaskViewIds` | configuration-or-constant | Design System Components | [frontend/src/design-system/components/DataTable/types.ts:248](../../../frontend/src/design-system/components/DataTable/types.ts#L248) | 5 | 1 个源码候选 |
| DS-238 | `StatusBadge` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/StatusBadge/Component.tsx:21](../../../frontend/src/design-system/primitives/StatusBadge/Component.tsx#L21) | 35 | 2 个源码候选 |
| DS-239 | `StatusBadgeProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/StatusBadge/types.ts:4](../../../frontend/src/design-system/primitives/StatusBadge/types.ts#L4) | 0 | 未关联 |
| DS-240 | `StatusSemantic` | pure-type | Foundations / tokens | [frontend/src/design-system/tokens/tokens.ts:3](../../../frontend/src/design-system/tokens/tokens.ts#L3) | 1 | 未关联 |
| DS-241 | `statusSemantics` | token-or-config-object | Foundations / tokens | [frontend/src/design-system/tokens/tokens.ts:17](../../../frontend/src/design-system/tokens/tokens.ts#L17) | 0 | 未关联 |
| DS-242 | `subscribeAcknowledgements` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/AcknowledgementStore.ts:103](../../../frontend/src/design-system/overlays/AcknowledgementStore.ts#L103) | 0 | 未关联 |
| DS-243 | `subscribeNotifications` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:209](../../../frontend/src/design-system/overlays/NotificationStore.ts#L209) | 0 | 未关联 |
| DS-244 | `subscribeToast` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/ToastStore.ts:26](../../../frontend/src/design-system/overlays/ToastStore.ts#L26) | 0 | 未关联 |
| DS-245 | `SummaryFact` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/SummaryPanel/index.tsx:58](../../../frontend/src/design-system/components/SummaryPanel/index.tsx#L58) | 4 | 1 个源码候选 |
| DS-246 | `SummaryMetric` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/SummaryPanel/index.tsx:41](../../../frontend/src/design-system/components/SummaryPanel/index.tsx#L41) | 4 | 1 个源码候选 |
| DS-247 | `SummaryPanel` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/SummaryPanel/index.tsx:21](../../../frontend/src/design-system/components/SummaryPanel/index.tsx#L21) | 4 | 1 个源码候选 |
| DS-248 | `SummaryPanelProps` | pure-type | Design System Components | [frontend/src/design-system/components/SummaryPanel/index.tsx:5](../../../frontend/src/design-system/components/SummaryPanel/index.tsx#L5) | 0 | 未关联 |
| DS-249 | `SummaryRow` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/SummaryPanel/index.tsx:50](../../../frontend/src/design-system/components/SummaryPanel/index.tsx#L50) | 4 | 1 个源码候选 |
| DS-250 | `Switch` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/Switch/Component.tsx:7](../../../frontend/src/design-system/primitives/Switch/Component.tsx#L7) | 3 | 1 个源码候选 |
| DS-251 | `SwitchProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Switch/types.ts:3](../../../frontend/src/design-system/primitives/Switch/types.ts#L3) | 0 | 未关联 |
| DS-252 | `TabItem` | pure-type | Design System Components | [frontend/src/design-system/components/Tabs/types.ts:1](../../../frontend/src/design-system/components/Tabs/types.ts#L1) | 0 | 未关联 |
| DS-253 | `TableDensity` | pure-type | Foundations / tokens | [frontend/src/design-system/tokens/tokens.ts:13](../../../frontend/src/design-system/tokens/tokens.ts#L13) | 0 | 未关联 |
| DS-254 | `TablePreferenceAdapter` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts:34](../../../frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts#L34) | 1 | 5 个源码候选 |
| DS-255 | `TablePreferenceContext` | react-context-object | Design System Components | [frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts:49](../../../frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts#L49) | 0 | 1 个源码候选 |
| DS-256 | `TablePreferenceProvider` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/DataTable/TablePreferenceProvider.tsx:4](../../../frontend/src/design-system/components/DataTable/TablePreferenceProvider.tsx#L4) | 1 | 8 个源码候选 |
| DS-257 | `TablePreferenceValue` | pure-type | Design System Components | [frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts:4](../../../frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts#L4) | 0 | 1 个源码候选 |
| DS-258 | `Tabs` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/Tabs/Component.tsx:3](../../../frontend/src/design-system/components/Tabs/Component.tsx#L3) | 8 | 未关联 |
| DS-259 | `TabsProps` | pure-type | Design System Components | [frontend/src/design-system/components/Tabs/types.ts:9](../../../frontend/src/design-system/components/Tabs/types.ts#L9) | 0 | 1 个源码候选 |
| DS-260 | `Textarea` | react-component-or-pattern-candidate | UI Primitives | [frontend/src/design-system/primitives/Textarea/Component.tsx:9](../../../frontend/src/design-system/primitives/Textarea/Component.tsx#L9) | 7 | 未关联 |
| DS-261 | `TextareaProps` | pure-type | UI Primitives | [frontend/src/design-system/primitives/Textarea/Component.tsx:3](../../../frontend/src/design-system/primitives/Textarea/Component.tsx#L3) | 0 | 未关联 |
| DS-262 | `Toast` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/Toast.tsx:39](../../../frontend/src/design-system/overlays/Toast.tsx#L39) | 0 | 未关联 |
| DS-263 | `ToastInput` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/ToastStore.ts:6](../../../frontend/src/design-system/overlays/ToastStore.ts#L6) | 0 | 未关联 |
| DS-264 | `ToastOptions` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/ToastStore.ts:7](../../../frontend/src/design-system/overlays/ToastStore.ts#L7) | 0 | 未关联 |
| DS-265 | `ToastProps` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/Toast.tsx:10](../../../frontend/src/design-system/overlays/Toast.tsx#L10) | 0 | 未关联 |
| DS-266 | `ToastProvider` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationProvider.tsx:78](../../../frontend/src/design-system/overlays/NotificationProvider.tsx#L78) | 0 | 3 个源码候选 |
| DS-267 | `ToastTone` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/ToastStore.ts:5](../../../frontend/src/design-system/overlays/ToastStore.ts#L5) | 0 | 未关联 |
| DS-268 | `tokens` | token-or-config-object | Foundations / tokens | [frontend/src/design-system/tokens/tokens.ts:15](../../../frontend/src/design-system/tokens/tokens.ts#L15) | 0 | 未关联 |
| DS-269 | `Tooltip` | react-component-or-pattern-candidate | Interaction Infrastructure | [frontend/src/design-system/overlays/Tooltip.tsx:51](../../../frontend/src/design-system/overlays/Tooltip.tsx#L51) | 2 | 1 个源码候选 |
| DS-270 | `TooltipProps` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/Tooltip.tsx:25](../../../frontend/src/design-system/overlays/Tooltip.tsx#L25) | 0 | 未关联 |
| DS-271 | `TruncatedText` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/TruncatedText/Component.tsx:31](../../../frontend/src/design-system/components/TruncatedText/Component.tsx#L31) | 0 | 未关联 |
| DS-272 | `TruncatedTextProps` | pure-type | Design System Components | [frontend/src/design-system/components/TruncatedText/Component.tsx:21](../../../frontend/src/design-system/components/TruncatedText/Component.tsx#L21) | 0 | 未关联 |
| DS-273 | `updateNotification` | runtime-function | Interaction Infrastructure | [frontend/src/design-system/overlays/NotificationStore.ts:160](../../../frontend/src/design-system/overlays/NotificationStore.ts#L160) | 0 | 未关联 |
| DS-274 | `useAppNavigationAdapter` | runtime-hook | Design System Components / layout | [frontend/src/design-system/layout/AppShell/AppNavigation.ts:15](../../../frontend/src/design-system/layout/AppShell/AppNavigation.ts#L15) | 0 | 未关联 |
| DS-275 | `useFloatingLayer` | runtime-hook | Interaction Infrastructure | [frontend/src/design-system/overlays/useFloatingLayer.ts:149](../../../frontend/src/design-system/overlays/useFloatingLayer.ts#L149) | 0 | 未关联 |
| DS-276 | `UseFloatingLayerOptions` | pure-type | Interaction Infrastructure | [frontend/src/design-system/overlays/useFloatingLayer.ts:17](../../../frontend/src/design-system/overlays/useFloatingLayer.ts#L17) | 0 | 未关联 |
| DS-277 | `useNotification` | runtime-hook | Interaction Infrastructure | [frontend/src/design-system/overlays/useNotification.ts:4](../../../frontend/src/design-system/overlays/useNotification.ts#L4) | 0 | 1 个源码候选 |
| DS-278 | `usePresence` | runtime-hook | Interaction Infrastructure | [frontend/src/design-system/overlays/usePresence.ts:11](../../../frontend/src/design-system/overlays/usePresence.ts#L11) | 0 | 1 个源码候选 |
| DS-279 | `useReducedMotion` | runtime-hook | Interaction Infrastructure | [frontend/src/design-system/overlays/useReducedMotion.ts:12](../../../frontend/src/design-system/overlays/useReducedMotion.ts#L12) | 1 | 2 个源码候选 |
| DS-280 | `useTablePreferenceAdapter` | runtime-hook | Design System Components | [frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts:51](../../../frontend/src/design-system/components/DataTable/TablePreferenceAdapter.ts#L51) | 0 | 未关联 |
| DS-281 | `VersionNode` | pure-type | Design System Components | [frontend/src/design-system/components/VersionTimeline/types.ts:3](../../../frontend/src/design-system/components/VersionTimeline/types.ts#L3) | 3 | 未关联 |
| DS-282 | `VersionTimeline` | react-component-or-pattern-candidate | Design System Components | [frontend/src/design-system/components/VersionTimeline/Component.tsx:20](../../../frontend/src/design-system/components/VersionTimeline/Component.tsx#L20) | 2 | 1 个源码候选 |
| DS-283 | `VersionTimelineProps` | pure-type | Design System Components | [frontend/src/design-system/components/VersionTimeline/types.ts:16](../../../frontend/src/design-system/components/VersionTimeline/types.ts#L16) | 0 | 未关联 |
| DS-284 | `VisiblePageRoute` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/navVisibility.ts:9](../../../frontend/src/design-system/layout/Sidebar/navVisibility.ts#L9) | 0 | 未关联 |
| DS-285 | `VisiblePages` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/navVisibility.ts:3](../../../frontend/src/design-system/layout/Sidebar/navVisibility.ts#L3) | 0 | 未关联 |
| DS-286 | `VisiblePageUser` | pure-type | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/navVisibility.ts:5](../../../frontend/src/design-system/layout/Sidebar/navVisibility.ts#L5) | 0 | 未关联 |
| DS-287 | `WorkflowPagePattern` | react-component-or-pattern-candidate | Page Patterns | [frontend/src/design-system/patterns/WorkflowPagePattern.tsx:5](../../../frontend/src/design-system/patterns/WorkflowPagePattern.tsx#L5) | 0 | 1 个源码候选 |
| DS-288 | `WorkflowPagePatternProps` | pure-type | Page Patterns | [frontend/src/design-system/patterns/types.ts:52](../../../frontend/src/design-system/patterns/types.ts#L52) | 0 | 未关联 |
| DS-289 | `WorkflowStep` | pure-type | Page Patterns | [frontend/src/design-system/patterns/types.ts:15](../../../frontend/src/design-system/patterns/types.ts#L15) | 0 | 未关联 |
| DS-290 | `WorkflowSteps` | react-component-or-pattern-candidate | Page Patterns | [frontend/src/design-system/patterns/WorkflowSteps.tsx:4](../../../frontend/src/design-system/patterns/WorkflowSteps.tsx#L4) | 1 | 未关联 |
| DS-291 | `writePermissionDisabledReason` | configuration-or-constant | Design System Components / layout | [frontend/src/design-system/layout/Sidebar/accessPolicy.ts:52](../../../frontend/src/design-system/layout/Sidebar/accessPolicy.ts#L52) | 5 | 未关联 |

## 重点反向查询示例

- 查询 `DataTable`：在 JSON 的 `exports` 按 `symbol` 查到其直接调用；需要查看某页用了哪些公共符号，在 `callers` 按 `file` 查。
- `Icons` 是命名空间，目录记录 `Icons` 直接引用；图标成员本身也可能通过根出口单独导出，按对应符号另查。
- `tokens`、公共类型与 Adapter 是公共契约的一部分，独立渲染样例不适用；但来源一致性、类型消费者和行为接线仍需验证。
- 页面 CSS 的 DS 类挂接在 [styles.md](styles.md) 与 [styles.json](styles.json)。

## 待补证边界

公共导出不等于产品可用或成熟。下一步应由 DS／App／业务负责人逐项认领，将状态/扩展点与测试断言、真实浏览器场景、主题/密度/长中文/窄屏/键盘、权限和结果语义关联；只有完成同条件验收才考虑提升成熟度。
