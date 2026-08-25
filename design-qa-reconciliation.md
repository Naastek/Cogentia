# Design QA — 月度出库对账长文本单元格

## Comparison setup

- Reference: `/var/folders/_y/63mhj5m95j1_7zx_dkfws6780000gn/T/codex-clipboard-62bdfcee-0404-4547-a14a-49c12384848b.png`
- Implementation: `/private/tmp/cogentia-reconciliation-truncated-hover.png`
- Browser: Codex in-app browser
- Viewport: 1600 × 1000 CSS px
- Implementation screenshot: 1600 × 1000 px
- State: authenticated local `cogentia-local` acceptance environment, month `2026-08`, two rows including batch `OBI-89903FDF`
- Focused interaction: first long system order number is hovered and its complete value is visible in the Design System tooltip

## Full-page comparison

- The existing Cogentia shell, page hierarchy, summary cards, filters, toolbar, typography, palette, borders, radii, icons and copy remain visually consistent with the reference.
- The implementation intentionally changes only table density and long-value disclosure. Reference rows are visibly tall; implementation rows measure 39 px and stay single-line.
- Current local amounts and record counts differ from the reference because the comparison uses synthetic local acceptance data rather than staging business data.

## Focused table comparison

- Long identifiers and source facts no longer expand column width or wrap into additional lines.
- Eleven cells in the local acceptance state report real overflow (`scrollWidth > clientWidth`), use `text-overflow: ellipsis`, `white-space: nowrap`, and remain keyboard-focusable.
- Hover displays the complete value in a readable tooltip without shifting the row or table layout.
- Keyboard focus also displays the same complete value and associates it through `aria-describedby`.
- Both visible rows measure 39 px; all cells in each row share the same height.
- Non-overflowing cells are not added to the tab order. Touch/no-hover CSS restores wrapping so the complete value remains accessible without hover.

## QA history

1. Initial implementation added ellipsis styling, but browser measurement showed auto table layout still expanded columns to the full long content width.
2. The Design System now treats columns with a truncation accessor as fixed-layout columns sized from the column contract instead of the longest row value.
3. Final browser measurement confirmed 11 actual overflows, 39 px rows, hover tooltip, keyboard tooltip, and no console errors.

final result: passed
