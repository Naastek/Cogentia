---
title: "Design Tokens｜零售部门业务运营系统 Retail Business OS"
version: "2.0"
format: "JSON（单一事实来源）+ 说明表"
note: "所有页面与组件的视觉数值唯一来源。禁止硬编码颜色/间距/字号/圆角/阴影；一律引用 token。"
---

# Design Tokens｜Retail Business OS

> 本文件是所有视觉数值的**唯一事实来源（single source of truth）**。Codex MUST 将其落为 `tokens.json` / CSS 变量 / TS 常量三种产物（见 `05-codex-handoff.md`），页面与组件只能引用 token，禁止硬编码。
>
> 命名约定：`类别.语义.层级`，全小写点分；CSS 变量映射为 `--{类别}-{语义}-{层级}`。
>
> 设计取向：暖灰工作区 + 深色编辑台侧栏 + 克制朱红主操作，使用柔和卡片、充足留白与明确选中面建立现代企业级数据系统。状态色仍独立覆盖 PRD 全集（normal/warning/danger/locked/disabled/archived/pending/active），主品牌红不得替代业务状态语义。

### 主题结构与生成约束

`docs/design/tokens.json` 与 `frontend/src/design-system/tokens/tokens.json` 必须逐字等价；顶层 `color` / `shadow` 是浅色默认值，`themes.dark.color` / `themes.dark.shadow` 覆盖深色主题。CSS 变量按同名语义展开，组件只能消费 `var(--color-*)`、`var(--shadow-*)`，不可复制色值或阴影值。

`workspace` 覆盖编辑台、侧栏文字/边界/表面；`interaction` 覆盖导航、标签页、分段控件、选项与选中行，并明确提供 `navCurrentIcon`、`rowSelectedText`。`shadow.role.sidebar` 与 `shadow.role.navCurrent` 用于侧栏和当前导航，避免页面 CSS 留存硬编码投影。

---

## 1. Color Tokens

### 1.1 基础语义色 JSON

```json
{
  "color": {
    "brand.primary":        "#C8251C",
    "brand.primary.hover":  "#A91E17",
    "brand.primary.active": "#861710",
    "brand.primary.subtle": "#FCEDEA",
    "brand.primary.border": "#EFC7C1",

    "bg.app":        "#F7F5F2",
    "bg.workspace":  "#F3F1ED",
    "bg.subtle":     "#F0EDE9",
    "bg.inset":      "#E8E3DE",
    "bg.sidebar":    "#14202B",

    "surface.card":     "#FFFEFC",
    "surface.raised":   "#FFFFFF",
    "surface.sunken":   "#FAF8F5",
    "surface.overlay":  "#FFFFFF",
    "surface.hover":    "#F8F4F1",
    "surface.selected": "#FFF0ED",
    "surface.header":   "#F8F6F3",

    "text.primary":   "#1C232B",
    "text.secondary": "#5C626A",
    "text.tertiary":  "#646970",
    "text.disabled":  "#676461",
    "text.inverse":   "#FFFFFF",
    "text.link":      "#B42318",

    "border.subtle":  "#EEE9E4",
    "border.default": "#E4DDD6",
    "border.strong":  "#D1C6BD",
    "border.focus":   "#C8251C",

    "focus.ring":     "#C8251C42"
  }
}
```

| Token | 用途 |
|---|---|
| `brand.primary` | 主操作按钮、激活导航、选中态、链接 |
| `brand.primary.subtle` | 选中行底、主色弱填充、信息提示底 |
| `bg.app` | AppShell 最底层背景 |
| `bg.workspace` / `bg.sidebar` | 暖灰内容画布 / 深色导航侧栏 |
| `surface.card` | 卡片、表格、抽屉、弹窗表面 |
| `surface.header` | 表头、PageHeader 背景 |
| `surface.selected` | 选中行/选中卡底色 |
| `text.primary/secondary/tertiary` | 主/次/元信息三级文字 |
| `border.*` | 分隔、卡边、强分隔、聚焦边 |

> 浅色主题的 `text.tertiary` 与 `text.muted` 统一为 `#646970`：在 `surface.card`（`#FFFEFC`）、`bg.app`（`#F7F5F2`）、`workspace`（`#F3F1ED`）和柔和表面（`#F0EDE9`）上均保留高于 4.5:1 的安全余量。`text.disabled` 在浅色主题使用 `#676461`、深色主题使用 `#A3B1C4`；即使组件不额外降低 opacity，也必须保持可读，禁用语义应由 `disabled`/`aria-disabled` 和交互行为表达，而不是以低对比度文字表达。

### 1.2 Status Color Tokens（PRD 必须全覆盖）

完整状态色（落地用，每个语义含 fg / bg / dot 三值）：

| 状态语义 | fg（文字/图标） | bg（标签底） | dot（圆点） | 典型业务状态 |
|---|---|---|---|---|
| `status.active` | `#1E3CA6` | `#EAF0FE` | `#2F5BEA` | 已生效 / 已上市 / 已上架 / 启用 |
| `status.success` | `#0F7B4A` | `#E6F5EC` | `#16A062` | 校验通过 / 导入成功 / 入账成功 |
| `status.pending` | `#966000` | `#FBF1DC` | `#D89614` | 待确认 / 审核中 / 校正中 |
| `status.warning` | `#A9520A` | `#FDEBDA` | `#E5731B` | 库存预警 / 成本缺失 / 接近底价 |
| `status.danger` | `#B42318` | `#FCE9E7` | `#E0392B` | 低于底价 / 金额异常 / 导入失败 |
| `status.locked` | `#3F4A63` | `#E7EAF1` | `#5A6580` | 已锁账 / 月结锁定 |
| `status.disabled` | `#5B6577` | `#F0F2F5` | `#B6BDCB` | 停用 |
| `status.archived` | `#5B6472` | `#EEF0F3` | `#9AA2B2` | 归档 / 已失效 / 已作废 / 已下架 |

```json
{
  "color.status.canonical": {
    "active":   { "fg": "#1E3CA6", "bg": "#EAF0FE", "dot": "#2F5BEA" },
    "success":  { "fg": "#0F7B4A", "bg": "#E6F5EC", "dot": "#16A062" },
    "pending":  { "fg": "#966000", "bg": "#FBF1DC", "dot": "#D89614" },
    "warning":  { "fg": "#A9520A", "bg": "#FDEBDA", "dot": "#E5731B" },
    "danger":   { "fg": "#B42318", "bg": "#FCE9E7", "dot": "#E0392B" },
    "locked":   { "fg": "#3F4A63", "bg": "#E7EAF1", "dot": "#5A6580" },
    "disabled": { "fg": "#5B6577", "bg": "#F0F2F5", "dot": "#B6BDCB" },
    "archived": { "fg": "#5B6472", "bg": "#EEF0F3", "dot": "#9AA2B2" }
  }
}
```

深色主题必须使用 `themes.dark.color.status`，而不是把浅色标签面混合到深色卡片上。深色状态底色为低亮度语义面，文字、圆点保持高亮度；这既保留语义差异，也保证状态卡、标签和通知在 `surface.card` 上的前景对比度。浅色 `status.pending`（`#966000` / `#FBF1DC`）、`status.disabled`（`#5B6577` / `#F0F2F5`）和 `status.archived`（`#5B6472` / `#EEF0F3`）的前景/标签底对比度均不低于 4.5:1。状态的 `text` / `bg` / `dot` / `border` 四元组必须整体覆盖，禁止只替换文字或底色。

| 深色状态面 | text | bg | 适用 |
|---|---|---|---|
| `status.active` | `#BFDBFE` | `#1E3A5F` | 生效、进行中 |
| `status.success` | `#A7F3D0` | `#123B2C` | 成功、已完成 |
| `status.pending` | `#FDE68A` | `#43351A` | 等待、处理中 |
| `status.warning` | `#FED7AA` | `#4A2B16` | 预警、需关注 |
| `status.danger` | `#FECACA` | `#4A2025` | 失败、风险 |

### 1.3 金额正负 & 趋势 Tokens

```json
{
  "color.value": {
    "money.positive": "#0F7B4A",
    "money.negative": "#B42318",
    "money.neutral":  "#1C232B",
    "money.muted":    "#85888D",

    "trend.up":   "#0F7B4A",
    "trend.down": "#B42318",
    "trend.flat": "#5C626A"
  }
}
```

| Token | 用途 |
|---|---|
| `value.money.positive` | 盈利、正向金额（仅盈亏/趋势场景上色） |
| `value.money.negative` | 退款、亏损、扣减、负数金额 |
| `value.money.neutral` | 普通金额默认色（= text.primary） |
| `value.trend.up/down/flat` | 同环比、增长率箭头方向色 |

> 约定：普通明细金额用 `money.neutral`，**只有盈亏与趋势**用 positive/negative，避免满屏红绿。

深色模式使用 `themes.dark.color.profit` 与 `themes.dark.color.trend`：盈利/上升为 `#86EFAC`，亏损/下降为 `#FCA5A5`，中性/持平使用 `#F8FAFC` / `#CBD5E1`。这些值在深色 `surface.card` 上满足正文级对比度，不允许继续复用浅色绿色、红色或灰色。

---

## 2. Typography Tokens

```json
{
  "font.family": {
    "sans":    "'PingFang SC','Microsoft YaHei','Source Han Sans SC','Helvetica Neue',Helvetica,Arial,sans-serif",
    "numeric": "'SF Mono','Roboto Mono','DIN Alternate',ui-monospace,'PingFang SC',monospace",
    "mono":    "'SF Mono','Roboto Mono',ui-monospace,Menlo,Consolas,monospace"
  },
  "font.size": {
    "2xs": "11px",
    "xs":  "12px",
    "sm":  "13px",
    "md":  "14px",
    "lg":  "16px",
    "xl":  "18px",
    "2xl": "22px",
    "3xl": "28px",
    "4xl": "34px"
  },
  "font.weight": {
    "regular":  400,
    "medium":   500,
    "semibold": 600,
    "bold":     700
  },
  "font.line": {
    "tight":   1.2,
    "snug":    1.35,
    "normal":  1.5,
    "relaxed": 1.65
  },
  "font.tracking": {
    "tight":  "-0.01em",
    "normal": "0",
    "wide":   "0.02em"
  }
}
```

语义排版角色（组件引用这些，而非裸 size）：

```json
{
  "type.role": {
    "page.title":    { "size": "font.size.2xl", "weight": "semibold", "line": "font.line.tight" },
    "section.title": { "size": "font.size.lg",  "weight": "semibold", "line": "font.line.snug" },
    "card.kpi":      { "size": "font.size.3xl", "weight": "semibold", "line": "font.line.tight", "family": "numeric" },
    "card.label":    { "size": "font.size.xs",  "weight": "medium",   "line": "font.line.snug", "color": "text.secondary" },
    "body":          { "size": "font.size.md",  "weight": "regular",  "line": "font.line.normal" },
    "body.strong":   { "size": "font.size.md",  "weight": "medium",   "line": "font.line.normal" },
    "table.header":  { "size": "font.size.xs",  "weight": "semibold", "line": "font.line.snug", "tracking": "wide", "color": "text.secondary" },
    "table.cell":    { "size": "font.size.sm",  "weight": "regular",  "line": "font.line.snug", "align": "center" },
    "table.number":  { "size": "font.size.sm",  "weight": "regular",  "line": "font.line.snug", "family": "numeric", "align": "right" },
    "meta":          { "size": "font.size.xs",  "weight": "regular",  "line": "font.line.snug", "color": "text.tertiary" },
    "badge":         { "size": "font.size.xs",  "weight": "medium",   "line": "font.line.tight" }
  }
}
```

**规则：** 表格正文 ≥ `sm`(13px)；非数字列居中；所有数字列用 `font.family.numeric` + `tabular-nums`；金额/数字右对齐。

---

## 3. Spacing Tokens

4px 基准刻度：

```json
{
  "space": {
    "0":  "0px",
    "1":  "2px",
    "2":  "4px",
    "3":  "8px",
    "4":  "12px",
    "5":  "16px",
    "6":  "20px",
    "7":  "24px",
    "8":  "32px",
    "9":  "40px",
    "10": "48px",
    "12": "64px",
    "16": "96px"
  }
}
```

| 场景 | 推荐 |
|---|---|
| 表格单元横向 padding | `space.4`(12) compact / `space.5`(16) standard |
| 卡片内边距 | `space.6`(20) ~ `space.7`(24) |
| section 间距 | `space.7`(24) ~ `space.8`(32) |
| 表单字段行距 | `space.5`(16) |
| 图标与文字间距 | `space.2`(4) ~ `space.3`(8) |
| 页面内容区边距 | `space.7`(24) |

---

## 4. Radius Tokens

```json
{
  "radius": {
    "none": "0px",
    "xs":   "4px",
    "sm":   "6px",
    "md":   "8px",
    "lg":   "12px",
    "xl":   "16px",
    "pill": "999px"
  },
  "radius.role": {
    "button": "radius.md",
    "input":  "radius.md",
    "card":   "radius.lg",
    "drawer": "radius.none",
    "dialog": "radius.xl",
    "badge":  "radius.xs",
    "tag":    "radius.xs",
    "chip":   "radius.pill"
  }
}
```

> 现代工作台以紧凑、克制的圆角建立层级：卡片 `lg`(12)、按钮/输入 `md`(8)、徽标 `xs`(4)、弹窗 `xl`(16)。贴边抽屉保持不圆角；`pill` 保持 `999px`，只用于胶囊标签、进度与头像。

---

## 5. Shadow Tokens

```json
{
  "shadow": {
    "none": "none",
    "xs":  "0 1px 3px rgba(48,35,28,0.05)",
    "sm":  "0 8px 22px rgba(48,35,28,0.07), 0 2px 6px rgba(48,35,28,0.04)",
    "md":  "0 14px 36px rgba(48,35,28,0.10), 0 3px 10px rgba(48,35,28,0.05)",
    "lg":  "0 24px 64px rgba(48,35,28,0.15), 0 6px 18px rgba(48,35,28,0.07)",
    "focus": "0 0 0 3px rgba(200,37,28,0.24)"
  },
  "shadow.role": {
    "card":         "0 10px 28px rgba(48,35,28,0.07), 0 2px 8px rgba(48,35,28,0.04)",
    "card.hover":   "0 16px 38px rgba(48,35,28,0.10), 0 4px 12px rgba(48,35,28,0.05)",
    "dropdown":     "shadow.md",
    "drawer":       "shadow.lg",
    "dialog":       "shadow.lg",
    "topbar":       "shadow.xs",
    "sticky.header":"shadow.sm",
    "sidebar":      "0 18px 42px rgba(15,23,32,0.18)",
    "nav.current":  "0 8px 20px rgba(4,10,16,0.20)"
  }
}
```

> 页面主卡片使用低透明度、较大扩散的柔和阴影；嵌套卡片通常只使用 `xs` 或无阴影。浮层（抽屉/弹窗/下拉）用 `md`/`lg`，禁止多层重阴影叠加。深色主题的对应覆盖位于 `themes.dark.shadow`，使用黑色透明投影而非暖灰投影。

---

## 6. Border Tokens

```json
{
  "border.width": {
    "0": "0px",
    "1": "1px",
    "2": "2px",
    "accent": "3px"
  },
  "border.style": { "solid": "solid", "dashed": "dashed" },
  "border.role": {
    "card":        { "width": "1", "color": "border.default" },
    "table.row":   { "width": "1", "color": "border.subtle" },
    "table.outer": { "width": "1", "color": "border.default" },
    "input":       { "width": "1", "color": "border.strong" },
    "input.focus": { "width": "1", "color": "border.focus" },
    "divider":     { "width": "1", "color": "border.subtle" },
    "status.marker": { "width": "2", "color": "（取对应 status.dot）" }
  }
}
```

> 状态优先使用 Badge、图标与柔和状态面表达。禁止把 3px 左侧硬轨作为通用选中态；表格选中行使用 `surface.selected` + `brand.primary.border` 内描边。

---

## 7. Z-index / Layer Tokens

```json
{
  "z": {
    "base":        0,
    "raised":      10,
    "sticky":      100,
    "table.header":110,
    "topbar":      200,
    "sidebar":     150,
    "dropdown":    1000,
    "drawer":      1100,
    "drawer.2":    1110,
    "dialog":      1200,
    "toast":      1300,
    "tooltip":    1400,
    "loading.overlay": 1500
  }
}
```

> 层级递增固定：sticky 表头 < 侧栏 < 顶栏 < 下拉 < 抽屉 < 弹窗 < toast < tooltip < 全局 loading。抽屉最多堆叠到 `drawer.2`。

---

## 8. Table Density Tokens

```json
{
  "table.density": {
    "comfortable": { "rowHeight": "52px", "cellPaddingY": "14px", "cellPaddingX": "16px", "fontSize": "font.size.md" },
    "standard":    { "rowHeight": "40px", "cellPaddingY": "10px", "cellPaddingX": "16px", "fontSize": "font.size.sm" },
    "compact":     { "rowHeight": "32px", "cellPaddingY": "6px",  "cellPaddingX": "12px", "fontSize": "font.size.sm" }
  },
  "table.part": {
    "header.height":   "40px",
    "header.bg":       "surface.header",
    "header.fg":       "text.secondary",
    "row.hover.bg":    "surface.hover",
    "row.selected.bg": "surface.selected",
    "row.stripe.bg":   "surface.sunken",
    "border.color":    "border.subtle",
    "frozen.shadow":   "shadow.sm",
    "sort.icon.color": "text.tertiary"
  }
}
```

| 密度 | 默认场景 |
|---|---|
| comfortable | KPI 旁的小型摘要表、低频配置表 |
| standard | 默认业务列表（Product / Sales Unit / 报价） |
| compact | 超宽长表（销售明细、库存流水、月结校正） |

---

## 9. Chart Color Tokens

```json
{
  "chart": {
    "categorical": [
      "#2F5BEA", "#16A062", "#D89614", "#7C5CE0",
      "#E5731B", "#0EA5B7", "#C2417F", "#5A6580"
    ],
    "sequential.blue": ["#EAF0FE", "#C5D4FB", "#8FA9F4", "#5C82EE", "#2F5BEA", "#1E3CA6"],
    "waterfall": {
      "total":     "#2F5BEA",
      "increase":  "#16A062",
      "decrease":  "#B42318",
      "subtotal":  "#3F4A63",
      "connector": "#C4CAD6"
    },
    "axis":      "#DCE0E8",
    "gridline":  "#EEF0F3",
    "label":     "#54607A",
    "tooltip.bg":"#1A2433",
    "tooltip.fg":"#FFFFFF"
  }
}
```

> **ProfitWaterfall 专用**：`total`（销售额/小计起止）蓝，`decrease`（退款、各项扣减）红，`increase`（极少，如调整加项）绿，`subtotal`（净销售额/各级利润）深蓝灰。图表配色与 status 色隔离。`categorical` 最多 8 类，超出归"其他"。

---

## 10. Status Color Tokens（汇总索引）

为方便组件直接索引，状态色集中映射（与 §1.2 一致）：

```json
{
  "statusToken": {
    "normal":   "color.status.canonical.active",
    "active":   "color.status.canonical.active",
    "success":  "color.status.canonical.success",
    "pending":  "color.status.canonical.pending",
    "warning":  "color.status.canonical.warning",
    "danger":   "color.status.canonical.danger",
    "locked":   "color.status.canonical.locked",
    "disabled": "color.status.canonical.disabled",
    "archived": "color.status.canonical.archived"
  },
  "businessStatusMap": {
    "已生效": "active", "已上市": "active", "已上架": "active", "启用": "active",
    "导入成功": "success", "入账成功": "success", "校验通过": "success",
    "待确认": "pending", "审核中": "pending", "校正中": "pending", "草稿": "pending",
    "库存预警": "warning", "成本缺失": "warning", "接近底价": "warning",
    "低于底价": "danger", "金额异常": "danger", "导入失败": "danger", "数据冲突": "danger",
    "已锁账": "locked", "月结锁定": "locked",
    "停用": "disabled",
    "归档": "archived", "已失效": "archived", "已作废": "archived", "已下架": "archived"
  }
}
```

> `businessStatusMap` 是中文业务状态 → 状态语义的唯一映射表。StatusBadge MUST 据此渲染，禁止页面自行决定颜色。

---

## 11. Motion Tokens（动效，克制）

```json
{
  "motion.duration": { "instant": "80ms", "fast": "140ms", "base": "200ms", "slow": "280ms" },
  "motion.easing": {
    "standard": "cubic-bezier(0.2, 0, 0, 1)",
    "enter":    "cubic-bezier(0, 0, 0, 1)",
    "exit":     "cubic-bezier(0.4, 0, 1, 1)"
  },
  "motion.role": {
    "drawer.enter": { "duration": "motion.duration.base", "easing": "motion.easing.enter" },
    "dialog.enter": { "duration": "motion.duration.fast", "easing": "motion.easing.enter" },
    "hover":        { "duration": "motion.duration.fast", "easing": "motion.easing.standard" },
    "skeleton":     { "duration": "1200ms", "easing": "linear", "loop": true }
  }
}
```

> 仅用于状态反馈与空间连续性。禁止装饰性循环动画（骨架除外）。
