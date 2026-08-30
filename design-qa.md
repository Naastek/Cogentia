# Design QA — 单任务数据源接入向导（2026-08-30 最终版）

- Source image: `/Users/junyu/.codex/generated_images/01a05138-7837-72c3-a078-423edae067b8/exec-03fdd8d9-a888-4faf-9a36-e375a22fa061.png`
- Implementation screenshot: `/Users/junyu/.codex/visualizations/2026/08/30/01a05138-7837-72c3-a078-423edae067b8/data-sources-option1-final-desktop.png`
- Combined comparison input: `/Users/junyu/.codex/visualizations/2026/08/30/01a05138-7837-72c3-a078-423edae067b8/data-sources-option1-comparison.png`
- Responsive screenshot: `/Users/junyu/.codex/visualizations/2026/08/30/01a05138-7837-72c3-a078-423edae067b8/data-sources-option1-mobile.png`
- Route: `http://127.0.0.1:5176/content/sources`
- Reference and implementation: 1487 × 1058 CSS pixels and raster pixels, device pixel ratio 1
- Responsive viewport: 720 × 900 CSS pixels and raster pixels, device pixel ratio 1
- State: isolated `cogentia_sources_option1_local` database; local system administrator; Douyin Open selected; all preparation steps initially incomplete; zero sync records; real callback, authorization and synchronization remain unavailable

## Full and focused comparison

The combined image places the selected option on the left and the implementation on the right at the same desktop viewport and state. The implementation preserves the chosen split workspace, compact source directory, one expanded current task, collapsed future tasks, a single all-data promise, collapsed help, and collapsed synchronization history. It deliberately keeps Cogentia's production sidebar, typography, status tokens, spacing and Lucide icon set; no unverified Douyin brand asset was introduced.

The implementation is slightly more compact than the concept because it removes decorative whitespace and turns the concept's generic numbered action list into exact platform path, completion evidence and required information from the verified guide. A separate focused crop was not needed: the complete source directory, selected source, current task and all future rows are visible together in both 1487 × 1058 inputs, so the combined full-view comparison already covers the only primary journey.

## Findings and iteration history

1. The duplicate in-page Content Management tab strip and the previous equal-weight four-step header are absent. Navigation exists only in the product sidebar and source directory.
2. The first screen states that account, video, interaction and fan data will all be requested without selection. Raw scope names and internal terms such as `Adapter`, endpoint and `setupProgress` are not visible.
3. Exactly one current step opens by default. Each task provides a platform path, completion check, required information and official HTTPS action; future tasks remain collapsed. Opening a future task does not relabel it as the current task.
4. Manual completion saves immediately and survived a browser reload. The flow advanced from identity verification to application creation and then to the unavailable callback step. The local state was restored to the initial incomplete preview after verification.
5. The callback step has no completion control and plainly says that the system has not supplied a valid callback address. No control claims that authorization, connection or synchronization has succeeded.
6. P1 correction: a pending save originally could return after the user switched sources and overwrite the new source's draft. The result and rollback are now scoped to the originating source key, with a deferred-request regression test.
7. P2 corrections: explicit closed state keeps a collapsed task closed across renders; nested coverage/guide cards were flattened; a redundant fifth Client Key task and duplicate blocker notice were removed; security and permission copy was rewritten in user language while preserving `Client Key` as the actual platform field to locate.
8. The desktop and 720-pixel responsive views report no document or application horizontal overflow. The responsive shell switches to the mobile app bar, all bounded source scrolling keeps `ds-scrollarea`, only public `@ds` controls are used, keyboard focus styling is visible, and final browser warning/error logs are empty.

Final result: passed

---

# Design QA — 数据源逐步接入引导（2026-08-30 修订）

- Source image: `/var/folders/_y/63mhj5m95j1_7zx_dkfws6780000gn/T/codex-clipboard-18d45e45-992d-4b3b-ae35-26278182b53b.png`
- Implementation screenshot: `/Users/junyu/DevProjects/Cogentia/.artifacts/data-sources-guided-desktop.png`
- Combined comparison input: `/private/tmp/cogentia-design-compare/combined.png`
- Narrow screenshot: `/Users/junyu/DevProjects/Cogentia/.artifacts/data-sources-guided-narrow.png`
- Route: `http://127.0.0.1:5174/content/sources`
- Reference and implementation CSS viewport: 2346 × 1552; the in-app browser capture excludes its host chrome
- Responsive viewport: 768 × 900 CSS pixels
- State: isolated `cogentia_sources_local` database; system administrator and content-read-only accounts; Douyin Open selected; developer identity and website application progress saved; real callback, OAuth, adapter, and synchronization remain unavailable

## Full and focused comparison

The combined comparison uses the user's rejected selection/checklist screen as the source and the current implementation at the same desktop viewport. The revised page keeps Cogentia's established shell and split source-directory workspace while replacing the selectable scope form with a read-only, visible explanation of every currently supported data group. The primary task is now a linear guide: exact platform location, action, completion test, information to fill or record, and an official HTTPS reference for each verified Douyin step.

The guide is deliberately longer than the previous first-viewport form because it now contains the information the user asked for. Scannability is preserved through numbered cards, stable field labels, visible scope descriptions, contextual security notices, and a collapsed synchronization history. Cogentia's existing dark operational sidebar, public `@ds` components, spacing, radii, typography, status tokens, and Lucide icons remain authoritative.

## Findings and correction history

1. Data scopes are no longer user-selectable. The server returns `all_supported`, and the UI visibly explains account, video, interaction, and fan coverage plus the platform-approval caveat.
2. Raw implementation values such as `verified`, `copy_to_cogentia`, and permission codes were replaced with Chinese task language. DTO values are closed unions and unknown values fail closed.
3. The first review found that a direct API caller could mark the adapter-owned callback step complete. The backend now permits `true` only for manual, unblocked guide steps and returns 422 for callback or unavailable-source progress; focused regression tests cover both paths.
4. Browser acceptance confirmed administrator save feedback, persistence after reload, read-only disabled controls, unavailable-adapter wording, manual-import separation, disabled authorization, and zero synchronization records without any false connected state.
5. At 768 × 900, the workflow, coverage, action area, definition list, and required-input rows collapse to one column. The document reports `scrollWidth === clientWidth` and has no horizontal overflow.
6. Desktop and narrow screenshots were inspected directly, then the old and new states were inspected together in the combined comparison. No blocking typography, spacing, border, cropping, or hierarchy issue remains.

Final result: passed

---

# Design QA — 数据源与同步

- Source image: `/Users/junyu/.codex/generated_images/01a05138-7837-72c3-a078-423edae067b8/exec-9e228d42-0611-46de-8dc9-573f201acbb0.png`
- Implementation screenshot: `/private/tmp/cogentia-sources-final-1586x992.png`
- Combined comparison input: `/private/tmp/cogentia-sources-final-comparison.png`
- Narrow screenshot: `/private/tmp/cogentia-sources-narrow-768x900.png`
- Route: `http://127.0.0.1:5174/content/sources`
- Reference and implementation viewport: 1586 × 992 CSS pixels
- Device pixel ratio: 1
- State: system administrator; Douyin Open selected; all readiness scopes and checklist items saved; external authorization still unavailable

## Full and focused comparison

The combined comparison places the reference on the left and the implementation on the right at the same viewport and state. The implementation preserves the selected two-column information architecture: searchable source directory, selected-source header, three readiness stages, explicit unavailable-authorization notice, two parallel preparation panels, persistent save action, disabled authorization action, and collapsed sync history.

The production shell and Design System remain authoritative, so the implementation keeps Cogentia's dark operational sidebar, existing typography, status tokens, spacing, borders, button language, and Lucide icon set instead of replacing the global shell or introducing unverified platform-brand assets. The visible structure, density, hierarchy, action placement, and source states match the chosen direction without duplicating the Content Management navigation above the page.

## Findings and correction history

1. The first integrated pass exposed an API response/body mismatch for saved readiness. The adapter was corrected to send only the two accepted fields and to unwrap the server's `{ sourceKey, readiness }` response.
2. Source-independent checklist copy replaced Douyin-only wording so every catalog item remains accurate.
3. Every bounded scrolling region now uses `ds-scrollarea`; a 768 × 900 breakpoint check confirmed a one-column workspace with no horizontal overflow (`scrollWidth === clientWidth`).
4. A failed-first-load regression was corrected so retry clears the previous error and restores the workspace.
5. Browser acceptance confirmed search, source switching, save feedback, persistence after reload and backend restart, disabled authorization, manual-only state, read-only controls, collapsed/expanded sync history, and the absence of duplicate page tablists.
6. Final browser console inspection returned no warnings or errors. The 1586 × 992 implementation had no horizontal overflow.

No blocking visual mismatch remains. The remaining differences are deliberate product-system constraints rather than missing UI: Cogentia's established shell is retained, and platform authorization remains disabled until a real adapter exists.

Final result: passed

---

# Content management design QA (historical)

## Evidence

- Selected visual target: `/Users/junyu/.codex/generated_images/01a047cc-985a-7960-8b05-1e180033528e/exec-42e7d99f-7362-4822-95ec-b0e18f059196.png`
- Final implementation screenshot: `artifacts/design-qa/content-management-implementation.png`
- Side-by-side comparison: `artifacts/design-qa/content-management-comparison.png`
- Viewport: desktop CSS viewport `1440 x 1000`; responsive checks at `1120 x 900` and `720 x 900`.
- State: authenticated local system administrator; five canonical-video rows grouped by product across three accounts and two creator types; 21-day trends; manual-source-only fixture.

## Findings

- No actionable P0, P1, or P2 mismatch remains.
- Information hierarchy: the selected target's page tabs, cross-field filters, KPI ribbon, grouping control, grouped canonical-video table, source/mapping state, and quick field-edit journey are preserved. The final user-selected module name is `内容管理`; the concept image's provisional `抖音内容数据` name is intentionally not copied.
- Product-system fit: the implementation uses Cogentia's existing sidebar, public `@ds` components, spacing, radii, color tokens, chart wrapper, table preference controls, drawers, loading/error states, and `ds-scrollarea`. It does not introduce a parallel visual system.
- Data density: the target's single dense toolbar is adapted into wrapped Design System filters so every required field remains usable at narrower widths. At 1120 px and 720 px, document scroll width equals viewport width; the data table retains its own bounded horizontal workspace.
- Data semantics: platform payment ROI is consistently described as payment amount divided by ad spend. Zero-spend ranges remain uncomputed rather than displaying a false zero. Overlapping multi-select groups explicitly warn that group totals cannot be added.
- Assets: three local acceptance thumbnails are real generated raster assets sized for table cells. No emoji, placeholder box, CSS art, handwritten SVG, or invented external-platform icon is used.
- Accessibility: named tabs, filters, selectors, buttons, tables, notices, and chart labels are present. The first pass exposed `NaN` in a zero-spend single-video chart, and the final browser pass caught the same risk in a mixed-ROI group chart. Non-calculable values now remain `null`, all-zero ranges omit the ROI series, and every visible chart has an explicit business description that matches its actual series. When sensitive metrics are unavailable, the ROI chart is withheld instead of relabelling a playback fallback as ROI.
- Runtime: navigation, filtering/grouping, label creation, single-product selection, field save, account-group creation, detail drill-down, total/group/ROI dashboards, and source truthfulness were exercised in the local browser. A clean final tab returned no runtime errors, no `NaN`/`Infinity`, no raw coverage codes, and no unknown Design System status warnings.

## Comparison history

1. Pass 1 confirmed the target hierarchy but found a P2 accessibility/data-presentation defect: the single-video ROI chart announced `NaN` for days whose ad spend was zero.
2. Fix: conditionally omit the ROI series when the selected range has no calculable values, keep spend/payment bars at zero, and add a visible notice explaining why ROI is uncomputed.
3. Pass 2: the combined source/implementation comparison preserves the intended dense operations-workspace shape while remaining within the Cogentia Design System.
4. Final semantic pass: group-chart missing ROI values use `null` plus a permission-aware chart description, the ROI page hides its chart when metric access is absent, and all content freshness/coverage/mapping labels resolve through the shared status map. Browser semantics contain no `NaN`; no P0/P1/P2 issue remains.

## Primary interactions tested

- Log in and open the independent top-level `内容管理` center.
- Traverse total overview, grouped analysis, canonical-video table, platform-payment ROI, accounts/creators, source/sync, and single-video detail.
- Search by unified video identifier and switch grouping dimensions, including identity status.
- Create a data label, assign one Product Center product, change owner/review state, save, and reopen the detail.
- Create a two-account overlapping account group and verify both selected-alliance and mini-program creator rows.
- Verify external connectors stay `未配置` while the explicitly manual local source is `手工可用`.
- Render at desktop, tablet, and narrow widths without document-level horizontal overflow.

final result: passed

---

# Sales data workspace design QA (historical)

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
