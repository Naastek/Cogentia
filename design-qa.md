# Column settings design QA — 2026-09-04

final result: passed

## Selected target and scope

The user selected the third displayed Product Design image: `exec-ee380406-c825-4aa1-839a-56c1f5f08f5c.png`.
The target and the actual 1487 × 1058 local screenshot were opened together for comparison.
This change applies its column workspace and menu design to the existing reconciliation page. Existing
navigation, KPI cards, reconciliation filters, real field names and business data remain the product context.
No new raster artwork is required; the existing Cogentia logo and Design System icons are reused.

## Verified implementation

- Searchable, fixed-size column settings with pinned and ordinary sections, quiet status labels,
  drag handles, visibility controls, ellipsis menus and one footer save action.
- Clean column-enabled headers with state indicators and one menu entry; matching header/row
  context menus expose supported sort/filter, fixed modes, movement and visibility.
- Pinning immediately moves a group to the left prefix. In-place freezing preserves base order.
  Removing a pin restores base order; moving within either section preserves the fixed mode.
- Reconciliation project and amount handling stay together for reorder, pin, freeze and visibility.
- Older left/right freezes are preserved. Layout persistence was exercised against local PostgreSQL:
  save, reload, sign in again, and recover the pinned order.
- Escape closes the child menu, leaves settings open and returns focus to its trigger.
- Real filter journey reduced the 35 synthetic rows to one, with a working clear-filter chip.
- Horizontal scroll moved from 0 to 2512px: pinned positions remained at x=280/470/750, in-place
  columns stopped at x=1002/1172, while the ordinary next column scrolled from x=1352 to x=-1160.
- Scrolling settings to the final imported field changed list scrollTop from 0 to 583 while the panel
  stayed at x=698.523, y=388, width=562, height=662. The child menu remained usable.
- At 640 × 720 the panel fits inside the viewport and its own list scrolls (465px viewport, 1464px content).

## Evidence

- Desktop/menu screenshot: `/tmp/cogentia-column-final-desktop.png`
- Narrow screenshot: `/tmp/cogentia-column-final-narrow.png`
- Local journey: `http://127.0.0.1:15173/sales/reconciliation`
- Data: September 2026, `本地验收·月度出库对账·合成店铺`, 35 synthetic lines.
- Component, floating-layer, normalization, persistence and integration regressions cover the new behavior.

## Review resolutions

The independent review's grouped visibility, legacy controlled single-sort clear action, and duplicate
save action findings are resolved. A legacy single-sort owner that cannot represent an empty sort
omits clear-sort; ordinary multi-sort tables retain it. Nested Escape preserves the parent panel.

## Remaining polish

P3: the production page retains its existing expanded navigation/KPI area and its denser typography;
the ideation image simplified those areas. No blocking layout, clipping or core interaction issue remains.
This design QA result does not replace release test, audit or deployment gates.
