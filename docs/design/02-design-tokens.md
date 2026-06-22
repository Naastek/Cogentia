---
title: "Design Tokens｜零售部门业务运营系统 Retail Business OS"
version: "1.0"
format: "JSON（单一事实来源）+ 说明表"
note: "所有页面与组件的视觉数值唯一来源。禁止硬编码颜色/间距/字号/圆角/阴影；一律引用 token。"
---

# Design Tokens｜Retail Business OS

> 本文件是所有视觉数值的**唯一事实来源（single source of truth）**。Codex MUST 将其落为 `tokens.json` / CSS 变量 / TS 常量三种产物（见 `05-codex-handoff.md`），页面与组件只能引用 token，禁止硬编码。
>
> 命名约定：`类别.语义.层级`，全小写点分；CSS 变量映射为 `--{类别}-{语义}-{层级}`。
>
> 设计取向：冷中性灰（slate）底 + 克制蓝主色，企业级数据系统，低饱和、高可信。状态色覆盖 PRD 全集（normal/warning/danger/locked/disabled/archived/pending/active），并含金额正负与趋势涨跌专用 token。

---

## 1. Color Tokens

### 1.1 基础语义色 JSON

```json
{
  "color": {
    "brand.primary":        "#2F5BEA",
    "brand.primary.hover":  "#2549C7",
    "brand.primary.active": "#1E3CA6",
    "brand.primary.subtle": "#EAF0FE",
    "brand.primary.border": "#C5D4FB",

    "bg.app":        "#F5F6F8",
    "bg.subtle":     "#EEF0F4",
    "bg.inset":      "#E8EBF0",

    "surface.card":     "#FFFFFF",
    "surface.raised":   "#FFFFFF",
    "surface.sunken":   "#FAFBFC",
    "surface.overlay":  "#FFFFFF",
    "surface.hover":    "#F4F6F9",
    "surface.selected": "#EAF0FE",
    "surface.header":   "#F7F8FA",

    "text.primary":   "#1A2433",
    "text.secondary": "#54607A",
    "text.tertiary":  "#8A93A6",
    "text.disabled":  "#B6BDCB",
    "text.inverse":   "#FFFFFF",
    "text.link":      "#2F5BEA",

    "border.subtle":  "#EAEDF2",
    "border.default": "#DCE0E8",
    "border.strong":  "#C4CAD6",
    "border.focus":   "#2F5BEA",

    "focus.ring":     "#2F5BEA66"
  }
}
```

| Token | 用途 |
|---|---|
| `brand.primary` | 主操作按钮、激活导航、选中态、链接 |
| `brand.primary.subtle` | 选中行底、主色弱填充、信息提示底 |
| `bg.app` | AppShell 最底层背景 |
| `surface.card` | 卡片、表格、抽屉、弹窗表面 |
| `surface.header` | 表头、PageHeader 背景 |
| `surface.selected` | 选中行/选中卡底色 |
| `text.primary/secondary/tertiary` | 主/次/元信息三级文字 |
| `border.*` | 分隔、卡边、强分隔、聚焦边 |

### 1.2 Status Color Tokens（PRD 必须全覆盖）

完整状态色（落地用，每个语义含 fg / bg / dot 三值）：

| 状态语义 | fg（文字/图标） | bg（标签底） | dot（圆点） | 典型业务状态 |
|---|---|---|---|---|
| `status.active` | `#1E3CA6` | `#EAF0FE` | `#2F5BEA` | 已生效 / 已上市 / 已上架 / 启用 |
| `status.success` | `#0F7B4A` | `#E6F5EC` | `#16A062` | 校验通过 / 导入成功 / 入账成功 |
| `status.pending` | `#9A6400` | `#FBF1DC` | `#D89614` | 待确认 / 审核中 / 校正中 |
| `status.warning` | `#A9520A` | `#FDEBDA` | `#E5731B` | 库存预警 / 成本缺失 / 接近底价 |
| `status.danger` | `#B42318` | `#FCE9E7` | `#E0392B` | 低于底价 / 金额异常 / 导入失败 |
| `status.locked` | `#3F4A63` | `#E7EAF1` | `#5A6580` | 已锁账 / 月结锁定 |
| `status.disabled` | `#8A93A6` | `#F0F2F5` | `#B6BDCB` | 停用 |
| `status.archived` | `#6B7280` | `#EEF0F3` | `#9AA2B2` | 归档 / 已失效 / 已作废 / 已下架 |

```json
{
  "color.status.canonical": {
    "active":   { "fg": "#1E3CA6", "bg": "#EAF0FE", "dot": "#2F5BEA" },
    "success":  { "fg": "#0F7B4A", "bg": "#E6F5EC", "dot": "#16A062" },
    "pending":  { "fg": "#9A6400", "bg": "#FBF1DC", "dot": "#D89614" },
    "warning":  { "fg": "#A9520A", "bg": "#FDEBDA", "dot": "#E5731B" },
    "danger":   { "fg": "#B42318", "bg": "#FCE9E7", "dot": "#E0392B" },
    "locked":   { "fg": "#3F4A63", "bg": "#E7EAF1", "dot": "#5A6580" },
    "disabled": { "fg": "#8A93A6", "bg": "#F0F2F5", "dot": "#B6BDCB" },
    "archived": { "fg": "#6B7280", "bg": "#EEF0F3", "dot": "#9AA2B2" }
  }
}
```

### 1.3 金额正负 & 趋势 Tokens

```json
{
  "color.value": {
    "money.positive": "#0F7B4A",
    "money.negative": "#B42318",
    "money.neutral":  "#1A2433",
    "money.muted":    "#8A93A6",

    "trend.up":   "#0F7B4A",
    "trend.down": "#B42318",
    "trend.flat": "#54607A"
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
    "xs":   "3px",
    "sm":   "5px",
    "md":   "7px",
    "lg":   "10px",
    "pill": "999px"
  },
  "radius.role": {
    "button": "radius.sm",
    "input":  "radius.sm",
    "card":   "radius.md",
    "drawer": "radius.none",
    "dialog": "radius.lg",
    "badge":  "radius.xs",
    "tag":    "radius.xs",
    "chip":   "radius.pill"
  }
}
```

> 企业系统取小圆角；卡片 `md`(7)、按钮/输入 `sm`(5)、徽标 `xs`(3)。抽屉贴边不圆角。禁止 > `lg` 的圆角。

---

## 5. Shadow Tokens

```json
{
  "shadow": {
    "none": "none",
    "xs":  "0 1px 2px rgba(20,36,51,0.04)",
    "sm":  "0 1px 3px rgba(20,36,51,0.06), 0 1px 2px rgba(20,36,51,0.04)",
    "md":  "0 4px 12px rgba(20,36,51,0.08), 0 1px 3px rgba(20,36,51,0.05)",
    "lg":  "0 12px 32px rgba(20,36,51,0.12), 0 4px 10px rgba(20,36,51,0.06)",
    "focus": "0 0 0 3px rgba(47,91,234,0.40)"
  },
  "shadow.role": {
    "card":         "shadow.xs",
    "card.hover":   "shadow.sm",
    "dropdown":     "shadow.md",
    "drawer":       "shadow.lg",
    "dialog":       "shadow.lg",
    "topbar":       "shadow.xs",
    "sticky.header":"shadow.sm"
  }
}
```

> 卡片几乎不投影（`xs`），靠边框分层；只有浮层（抽屉/弹窗/下拉）用 `md`/`lg`。禁止超过 `lg` 的堆叠悬浮感。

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
    "status.bar":  { "width": "accent", "color": "（取对应 status.dot）" }
  }
}
```

> 行级状态用左侧 3px 状态条（`status.bar`）表达，不整行染底。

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
    "comfortable": { "rowHeight": "48px", "cellPaddingY": "14px", "cellPaddingX": "16px", "fontSize": "font.size.md" },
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
