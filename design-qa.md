# 货品匹配管理 Design QA

- source visual truth: `/Users/junyu/.codex/generated_images/019fc81a-b910-71f2-86f0-e09d7fb5e48c/exec-0a2f7027-9b5c-4e58-bd52-e47d233b9196.png`
- implementation screenshot: `/Users/junyu/.codex/visualizations/2026/08/03/019fc81a-b910-71f2-86f0-e09d7fb5e48c/cogentia-mappings-qa/implementation-desktop.jpg`
- focused edit-state screenshot: `/Users/junyu/.codex/visualizations/2026/08/03/019fc81a-b910-71f2-86f0-e09d7fb5e48c/cogentia-mappings-qa/edit-modal.jpg`
- combined comparison: `/Users/junyu/.codex/visualizations/2026/08/03/019fc81a-b910-71f2-86f0-e09d7fb5e48c/cogentia-mappings-qa/comparison.jpg`
- viewport: desktop browser viewport requested at 1487 x 1058; implementation capture reported 1386 x 1058 pixels at device scale 1. Source is 1487 x 1058 pixels. The combined comparison normalizes both to equal column width.
- state: authenticated system administrator, three realistic mapping rows, one pending good, one historical binding difference; edit modal and successful save were exercised.

## Full-view comparison evidence

The selected visual direction and implementation retain the same dark navigation, warm neutral canvas, compact enterprise table, red active navigation, restrained semantic badges, and source-to-goods relationship hierarchy. The implementation intentionally uses the current Cogentia information architecture: `/sales/volume/mappings` is a module subpage highlighted under `销量数据`, not a fourth dashboard tab. It also uses the project-owned `DataTable`, `Select`, `Input`, `Modal`, badges, KPI cards, spacing tokens, and scroll treatment.

## Focused region comparison evidence

The edit-state capture verifies that a row action opens a Design System modal, shows the immutable source code and warehouse, identifies the current target, provides an exact goods selector, explains the historical-data boundary, and disables save until the target changes. Browser interaction selected another goods ID, saved it, closed the modal, refreshed the row, and produced no console warnings or errors.

## Required fidelity surfaces

- Fonts and typography: passed. Existing Cogentia font stack, heading scale, compact table text, muted identifiers, and badge weights are used consistently; no custom display font was introduced.
- Spacing and layout rhythm: passed. Page header, notice, four KPI cards, filter grid, table panel, and modal follow existing spacing and radius tokens. The table remains in the shared scroll area.
- Colors and visual tokens: passed. All surfaces, borders, shadows, active navigation, warning, pending, and success colors come from Design System tokens.
- Image quality and asset fidelity: passed. This workflow contains no product imagery or custom decorative assets. The existing Cogentia logo and icon library are preserved; no CSS art, emoji, or handcrafted SVG was added.
- Copy and content: passed. Copy distinguishes future matching rules from confirmed historical bindings and identifies the safe route for historical corrections.
- Accessibility and behavior: passed. Inputs have accessible labels, row actions are keyboard reachable through the shared table action menu, the modal uses focus trapping and escape handling, read-only permission state is explicit, and search/filter/save paths were tested.

## Findings

No actionable P0, P1, or P2 findings remain.

The mock's top-level fourth tab, bulk staged footer, and direct inline action links were intentionally not copied because the later unified-sales-volume decision and current Design System require a module subpage, per-row signed save, and the shared table action menu. A short instruction was added above the table so the row action is discoverable.

## Comparison history

- Initial comparison: the shared `DataTable` collapses the operation column into its row action menu, which was less explicit than the mock's inline links.
- Fix: added “选择一行可打开修改操作” to the section description.
- Post-fix evidence: the row opened one `修改` action, the action opened the modal, a new target was selected, and the save completed successfully.

## Primary interactions and console

- Opened `/sales/volume/mappings` through an authenticated local environment.
- Loaded mapping counts and realistic history-difference data.
- Opened a row action, opened the edit modal, changed the exact goods ID, and saved.
- Confirmed the modal closed and the target row refreshed.
- Browser console warnings/errors: none.

## Follow-up polish

- P3: a future shared DataTable option could support always-visible row actions on very wide operational tables, but the current shared action-menu behavior is consistent with the product.

final result: passed
