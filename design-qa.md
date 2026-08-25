# Sales data workspace design QA

## Evidence

- Source visual truth: `/Users/junyu/.codex/generated_images/019fcd42-e453-7f11-97c1-1c4579f57537/exec-e08386fa-43b7-4372-b927-7644d6f5f87a.png`
- Final implementation screenshot: `/Users/junyu/.codex/visualizations/2026/08/04/019fcd42-e453-7f11-97c1-1c4579f57537/sales-data-implementation-final.png`
- Full-view comparison: `/Users/junyu/.codex/visualizations/2026/08/04/019fcd42-e453-7f11-97c1-1c4579f57537/sales-data-comparison-final.png`
- Focused KPI/trend comparison: `/Users/junyu/.codex/visualizations/2026/08/04/019fcd42-e453-7f11-97c1-1c4579f57537/sales-data-focused-comparison-final.png`
- Viewport: desktop CSS viewport `1600 × 1000`; responsive checks at `1120 × 900` and `720 × 900`.
- Pixels and normalization: source `1487 × 1058`; implementation capture `1417 × 1000` at device scale 1. The full comparison scales both to 1000 px high; the focused comparison uses matched KPI/trend crops scaled to 700 px high. The in-app browser capture excludes 183 px of its outer host surface while the page itself reported a 1600 px CSS viewport.
- State: authenticated sales administrator; August 2026; overview with amount access; realistic quantity, amount, confirmation, warehouse, shop, and goods data.

## Findings

- No actionable P0, P1, or P2 mismatch remains.
- Typography: the implementation retains Cogentia's existing Chinese system font stack, weights, and compact information hierarchy. KPI emphasis, supporting copy, control text, and table text remain readable without broken wrapping.
- Spacing and layout: the selected hierarchy is preserved: shared filters, dual primary KPIs, confirmed/pending supporting KPIs, combined trend, contribution ranking, then sales details. The implementation deliberately uses the existing Cogentia sidebar, page header, spacing, radii, borders, and shadows rather than importing the concept image's separate visual system.
- Colors and tokens: the concept's blue accent is mapped to Cogentia's existing brand/status tokens. This is an intentional product-system constraint, not a fidelity defect. Amount status semantics remain text-backed and do not rely on color alone.
- Image quality and assets: the target contains no product photography, illustrations, or non-standard raster assets. Existing Lucide and Design System icons are preserved; no placeholder, CSS-art, emoji, inline-SVG, or generated-image substitute was introduced.
- Copy and content: “销量数据” is consistently renamed to “销售数据”. Copy distinguishes quantity by outbound date, amount from imported snapshots, and confirmed versus pending reconciliation state.
- Accessibility and interaction: filters and segmented controls retain semantic labels; quantity and currency axes are separately described; amount access is permission-gated. Trend metric, ranking metric/dimension, details tab, and shop × goods dimension were exercised. No browser console errors were observed.
- Responsiveness: document scroll width matched viewport width at 1120 px and 720 px. Summary and analysis grids collapsed without horizontal page overflow.

## Comparison history

1. Pass 1 found a P2 ranking-header wrap: “贡献排行” broke across two lines because two segmented controls competed for the narrow panel header.
2. Fix: stacked the ranking title and controls, kept the title non-wrapping, and moved confirmed/pending amounts into independent KPI cells to better match the selected hierarchy.
3. Pass 2 evidence: `sales-data-implementation-final.png`, `sales-data-comparison-final.png`, and `sales-data-focused-comparison-final.png`. The title is stable, controls remain usable, KPI scanning order matches the target, and no P0/P1/P2 issue remains.

## Primary interactions tested

- Login and permission-protected workspace entry.
- Switch combined trend to sales-amount-only.
- Switch from overview to full details.
- Switch details to shop × goods and confirm sales amount/status columns.
- Render at desktop, tablet, and narrow responsive widths.
- Check browser console errors: none.

## Follow-up polish

- P3: production data with multiple periods will make the line series visually richer than the single-period QA fixture. This does not affect layout or interaction acceptance.
- Latest focused QA: [`design-qa-reconciliation.md`](design-qa-reconciliation.md).

final result: passed
