# Cogentia UI System Contract

> Status: Current living contract after the UI System 2.0 convergence.
> Audience: Codex agents, frontend engineers, reviewers.
> Authority: This file governs Design System ownership, interaction and UI acceptance. The implementation workflow, review and release process lives in `docs/development-standards.md`; backend security, RBAC, masking, audit and month-close rules remain governed by `AGENTS.md` and runtime tests.

## 1. Purpose

Cogentia is a dense internal Retail Business OS. New UI must grow from stable product semantics, not from page-local styling choices.

The UI system is therefore a contract:

- Pages compose approved shell, patterns, components, and business primitives.
- Components express shared interaction semantics: states, permissions, masking, overlays, keyboard access, and motion.
- Business values use shared display primitives so money, cost, profit, commission, status, date, and quantity never drift across pages.
- Backend remains authoritative for permissions, sensitive masking, read-only month-close history, audit logs, validation, and transactions. Month close does not lock months or block normal business writes. Frontend UI may guide users, but it must not become the security boundary.

### Defaults, exceptions and implementation status

Defaults below apply to new UI and to the owning area of an authorized change. An allowed exception
must name the affected component or journey, the business or accessibility reason, and the acceptance
evidence in the change review. It does not permit page-local Design System forks or weakening
permissions, masking, data meaning, keyboard access or required risk confirmation.

Rules describe the intended behavior; they are not a claim that every existing screen conforms.
Known differences are recorded in [Current implementation differences](#current-implementation-differences).
A documentation-only change does not migrate tokens, components, dependencies or product copy.
Implementation and verification follow the authorized scope in `docs/development-standards.md`.

## 2. Layering Model

All new UI must belong to exactly one layer before implementation starts.

| Layer | Responsibility | Examples | Must not contain |
|---|---|---|---|
| App Shell | Stable authenticated chrome | Topbar, Sidebar, page outlet, overlay root | Business data fetching, page-specific branching, permission semantics |
| Foundations | Design constants and global primitives | tokens, typography, spacing, radius, shadow, z-index, motion roles | Page-specific CSS constants |
| Interaction Infrastructure | Shared behavior for overlays, feedback and animation | Portal, Presence, FocusTrap, OverlayManager, FeedbackProvider, reduced-motion helpers | Business-specific copy, API errors or workflows |
| UI Primitives | Small reusable controls | Button, Input, Select, DatePicker, Checkbox, Switch, SegmentedControl, Panel, Chip | Feature-specific data loading |
| Design System Components | Cross-page UI blocks | DataTable, FilterBar, Tabs, SectionNav, Modal, Drawer, Popover, DropdownMenu, FeedbackNotice, OperationNotification, LoadingState, ConfirmDialog | Feature-only table/modal/notification variants |
| Business Components | Domain semantics reused across pages | MoneyText, PercentText, QuantityText, DateText, StatusBadge, PermissionMask, ImportWizard, PermissionMatrix, ProfitWaterfall | Generic styling without business meaning |
| Page Patterns | Approved page skeletons | ListPage, ObjectDetailPage, AnalyticsPage, WorkflowPage, SettingsPage | Endpoint-specific implementation details |
| Feature Screens | Business assembly | Product, Sales Unit, Sales Import, Month Close, Profit, Inventory, System | New visual language, custom overlays, custom value formatting |

Rule: if a page needs a UI element that already exists at a lower layer, it must reuse it. If the element does not exist, first decide which layer owns it, then implement it there.

## 3. Shell And Routing Contract

The authenticated application uses a thin shell plus declarative route and navigation projections:

- `AppShell` owns only layout chrome: Topbar, Sidebar, content outlet, overlay slot, responsive/collapsed layout.
- `AuthenticatedShell` owns session context, runtime permissions, account dialogs, password reset dialogs, and global alerts. Historical month-close records are read-only business facts, not a global write-lock state.
- `frontend/src/app/routes.ts` is authoritative for paths, page type, permissions, release status,
  route matching and legacy redirects. `reservedCenters.ts` is the Sidebar projection; tests must
  keep its released-page metadata aligned with the route registry.
- Do not introduce a mandatory global month-lock status bar. Where historical month-close snapshots are shown, preserve their source and historical status without disabling normal writes.
- Old routes use client-side replace redirects. Do not claim HTTP 301 unless server config is separately changed.
- Unknown route renders NotFound. Direct URL without permission renders NoPermissionState.
- A nested Sidebar page uses its highlighted row, foreground and focus ring as the complete
  current-page signal. Do not add a second dot, luminous point, rail or other competing active
  marker inside the highlighted row.
- A multi-page Sidebar module stays on the Sidebar surface instead of introducing a bordered,
  padded or shadowed group card. Its disclosure arrow remains visible when either the module row
  or the disclosure control is hovered, and keyboard focus uses the shared focus ring.
- Sidebar is the single navigation surface for peer pages in a business center, including its
  narrow-screen menu. Page-level tabs are for local views, not a second copy of the same routes.
  Expanded navigation labels need no explanatory hover tooltip; collapsed icons keep their label
  tooltip, and unavailable actions keep the actual access reason.

- Sidebar hierarchy has distinct horizontal levels: center, noninteractive group heading, then
  grouped page with an additional `--space-4` inset. All centers use the same rule; group headings
  must not look like selectable pages. Do not flatten grouped pages onto the heading's text edge.
- “常用” contains only explicitly saved pages, filtered by the current account's effective access.
  Right-click a page (or Shift+F10 / ContextMenu on its focused link) to 收藏 / 取消收藏 using the
  shared DropdownMenu. Do not show an unlabelled global star whose target is ambiguous. Menus
  close on scroll, account/access changes and Escape; focus returns to the originating link.
- Sidebar resize hit area and visible line are separate: an 8px transparent drag target with a
  1px line on hover, focus and drag. Do not add glow or a thick rail. Keep keyboard resizing.
- Sidebar shares the project-owned scrollbar controller with tables and all other scrollports.
  Both axes hide by default, show on scrolling or rail interaction, and fade after 700ms idle.
  The thumb is 4px visually, with a 16px transparent drag target and a minimum 32px thumb length.
  Do not use native scrollbar UI, persistent tracks, or layout-changing gutters.

Current public shape (simplified; source of truth is `frontend/src/app/routes.ts`):

```ts
type PagePatternType = 'list' | 'object-detail' | 'analytics' | 'workflow' | 'settings';

type LegacyRedirect = {
  from: string;
  to: string;
  replace: true;
};

type RouteDefinition = {
  id: string;
  path: string;
  title: string;
  centerId: string;
  pageId: string;
  type: PagePatternType;
  releaseStatus: 'released' | 'preview' | 'reserved';
  permission?: string;
  anyPermissions?: string[];
  allowedRoleIds?: string[];
  visibilityPageKey?: string;
};

type CogentiaModule = {
  center: CenterDefinition;
  pages: PageDefinition[];
  legacyRedirects?: LegacyRedirect[];
  permissions?: string[];
};
```

## 4. Page Pattern Contract

New pages must select one approved pattern:

| Pattern | Required structure | Typical routes |
|---|---|---|
| ListPage | PageHeader, KPI row optional, FilterBar, DataTable, optional DetailDrawer | products, sales units, quotes, inventory, users |
| ObjectDetailPage | PageHeader, object status, URL-synced Tabs, version/timeline panels, related tables | product detail, sales unit detail |
| AnalyticsPage | PageHeader, scope/filter controls, KPI cards, charts/tables, drilldown drawer | profit dashboard, performance dashboard |
| WorkflowPage | Stepper or staged sections, validation panel, result table, explicit confirm action | sales import; month-close history uses a read-only view |
| SettingsPage | Sectioned forms, permission guard, audit hint, save confirmation | permissions, API keys, business rules |

Page-level anti-patterns:

- No private PageHeader + FilterBar + DataTable layout when a Page Pattern exists.
- No page-local `<table>` for business lists.
- No page-local modal, drawer, dropdown, popover, or tooltip implementation.
- No page-local value formatting for money, percent, quantity, date, status, sensitive fields, or masked values.
- No browser-native `date`, `month`, `week`, `time` or `datetime-local` picker. Calendar and
  period selection use the public `DatePicker` module (`date`, `month` or `range` mode); extend
  that module before adding another temporal picker.
- No decorative animation, gradient/orb background, marketing hero, or page-specific visual theme.

### Visual hierarchy and alignment

Desktop workspaces use compact, token-owned chrome: `--layout-page-padding-x/y` controls the
outer gutter, `--layout-page-gap` separates peer sections, `--layout-panel-padding` owns panel
insets, and `--layout-section-gap` separates related content. PageHeader uses a 22px semibold title
and keeps actions beside it when they fit; only narrow content panes (720px or less) force a new
row. Wider screens do not introduce proportional empty gutters. Keep the existing 34px desktop
and 44px touch control contract; density comes from fewer containers and repeated explanations,
not smaller hit targets. Use one surface per task group, with unboxed headings and context inside.

#### Surfaces, borders and radius

Default: group related content through spacing and tonal surfaces. Resting cards have no decorative
border or shadow; nested groups use a quieter fill or whitespace instead of another outlined card.
Floating menus and dialogs retain elevation, and keyboard focus retains the shared visible ring.
Hover changes tone without glow or movement.

When a visible boundary is needed, use the shared component's border role, ordinarily 1px.
A 0.5px hairline is allowed only for nonessential separators after checking the supported displays,
browser zoom and both themes. Focus indicators, control boundaries needed for recognition and
semantic emphasis use their own sufficient width and contrast; never replace all lines with 0.5px.
Decorative colored left rails are not a default card treatment. Semantic lines in `FeedbackNotice`,
`ContextNote tone="caution"`, timelines and shared selection patterns remain allowed when they carry
meaning and are accompanied by text or another non-color cue. This allowance does not override
the specific Sidebar, contained-tab or status-badge treatments in this contract.

Selected navigation rows, options and table rows use tone and text emphasis without a perimeter
outline. Contained tabs follow the single-selection treatment specified below. Table separators
stay quiet; frozen cells share the row surface without a permanent divider or edge shadow, and
their shared header indicator identifies the frozen state. Global helper launchers use secondary
emphasis.

Radius roles are structural:

- Primary cards, persistent notices and page-level panels use `--radius-lg` (10px).
- Buttons, inputs, table shells, filter bars, tabs and nested content panels use
  `--radius-md` (8px).
- Menus, popovers, select lists and other compact floating layers use `--radius-sm` (6px).
- Dialogs use `--radius-xl` (12px). `--radius-xs` (4px) is reserved for compact inner items,
  while `--radius-pill` is reserved for semantic chips, progress
  tracks and avatars; it must not be used to make ordinary controls or cards capsule-shaped.
- Nested rounded surfaces must keep concentric corners: the inset surface steps down by the inset
  distance instead of reusing the outer radius. For an equal inset, use
  `inner radius = max(0, outer radius - inset)` as the geometric reference, then resolve it through
  shared radius roles. This applies to nested surfaces sharing an outer silhouette, not every
  unrelated control inside a panel. `SegmentedControl` therefore owns an
  `--radius-md` track and `--radius-sm` items. Feature and business CSS must not override its
  `border-radius` through `.ds-segmented-control*` selectors
  (`feature-design-system-radius-override`).
- Production CSS must not contain hard-coded non-zero `border-radius` values. The UI contract
  scanner enforces token use.

#### Color ownership and palette choices

Default: use the existing semantic tokens for surfaces, text, borders, actions, focus, status and
charts. A palette change belongs in Design System and must preserve those public meanings.

- Neutral surfaces and graphite text form the workspace in both themes. The light sidebar is a
  neutral inset surface; dark mode uses charcoal instead of a separate saturated navy palette.
  One restrained blue family owns primary actions, links, focus and the primary chart series.
  Status colors remain semantic; categorical chart colors remain distinct when data requires them.
  Keep runtime JSON, CSS and `docs/design/tokens.json` synchronized and verify text/mark contrast.
  Current maintenance is manual: `tokens.ts` imports runtime JSON; CSS and motion lifecycle constants
  have separate declarations. D02 aligns pageTitle JSON to 22px/600 and table cellPaddingX to
  14px/10px/8px while preserving rendered CSS and its assertions. The explicit registry at
  `frontend/src/design-system/tokens/token-map.json` covers token CSS declarations, the PageHeader
  role and every JSON leaf; `scripts/verify-design-tokens.mjs` rejects drift and unregistered entries
  through the UI contract gate. CSS-only values and historical JSON remain individually frozen
  with owners and exit conditions. No CSS generator or JSON-only authority has been established.
- Radix Colors is an optional foundation, not a mandatory replacement or a page-level API. If
  adopted, map its scales to the existing semantic tokens: steps 1–2 for backgrounds, 3–5 for
  component states, 6–8 for borders, 9–10 for solid fills and 11–12 for text. Brand requirements,
  status meanings and categorical/sequential charts may need distinct token-owned palettes.
  Check actual color pairs and states; scale membership alone does not prove accessibility.
  References: [Radix scale roles](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale)
  and [semantic aliases](https://www.radix-ui.com/colors/docs/overview/aliasing).
- Normal-size text, including disabled copy, meets 4.5:1 in both themes. Communicate disabled
  state through behavior, `disabled`/`aria-disabled` and cursor, without lowering copy opacity.
  Keep status foreground/background pairs together. Focus rings, essential chart marks and
  boundaries required to identify controls or states meet 3:1 against adjacent surfaces;
  decorative gridlines and separators do not carry that identification alone.
- Yellow is reserved for pending attention and red for danger, never ordinary navigation.
  Status presentation follows section 7; verify each presentation against its actual surface.
- Foreground ownership stops at component boundaries. Feature CSS must not use broad descendant
  selectors such as `.feature-card span` or `.feature-actions svg`, or `.ds-*` selectors, to set
  `color`, `fill` or `stroke`. Target a direct structural child or a feature-owned class. Filled
  controls keep their shared foreground/background pair in default, hover, focus, active, loading
  and disabled states; callers must not override either half.

#### Typography defaults and exceptions

Default: keep an ordinary page to no more than four primary text-size levels; prefer three or fewer
when they express the hierarchy clearly, with consistent roles.
Use about 14px for primary reading, the existing 13px role for dense table content where appropriate,
and at least 12px for new auxiliary labels. Use weight, spacing and readable text tones to organize
related information before adding another size. Do not reduce contrast or hit targets to fit content.

KPI values, chart labels, complex detail views and accessibility needs may justify additional
levels. Review the purpose of each level rather than counting every size across the shell, page
and overlays or limiting the entire Design System to four tokens. New visible copy must not be
smaller than 12px; this also applies to chart labels and shared navigation markers.

#### Token enforcement

The following mechanical rules apply to feature and business-component CSS:

- Color-bearing properties (`color`, `background*`, `fill`, `stroke`, `border-*-color`,
  `outline-color`) must reference tokens or declared custom properties. Hard-coded `#hex`,
  `rgb()` and `hsl()` values are rejected (`feature-hardcoded-color`). Sequential chart palettes
  (for example the region map scale) live in `tokens.css` as `--chart-map-*` with light and dark
  variants; components consume them through `var()` so both themes stay in sync.
- `font-size` uses `--font-size-*` tokens only (`feature-raw-font-size`). The typography policy
  above also requires review of the token's resolved size; token use alone does not prove compliance.
- `transition` and `animation` timing uses `--motion-duration-*` and `--motion-easing-*` tokens
  (`feature-motion-literal`). Hard-coded durations, easing keywords and `cubic-bezier()` values
  are rejected outside `prefers-reduced-motion` blocks.
- `z-index` uses the `--z-*` layering scale (`feature-z-index-scale`). Single-digit literals are
  reserved for local stacking inside one component; anything at page scope or above uses tokens,
  and `var()` fallbacks must never smuggle in a literal layer.
- Grid containers whose height can exceed their content (for example a panel beside a taller
  sibling in a shared grid row) must declare `align-content: start` (or an intentional
  alternative). The default `stretch` silently inflates auto rows and produces phantom whitespace.

Shell layout ownership is absolute:

- Feature and business-component CSS must not select `.ds-app-shell`, `.ds-sidebar` or
  `.ds-app-content` (`feature-shell-layout-override`). Narrow-viewport shell behavior (sidebar
  hidden at 720px and below, single-column content, content padding) is owned globally by the
  shell; pages must not re-declare it per page.
- Overrides of Design System classes must be nested under a feature- or business-component-owned
  class (`feature-unscoped-design-system-class`). A root-level `.ds-*` selector leaks to every
  instance of that control app-wide. The `ds-` prefix is the Design System namespace: feature and
  business components must not assign `ds-*` classes to their own markup.

Filter bars and toolbars compose controls, they do not stretch them:

- Hug-content controls (SegmentedControl, Chip groups) keep their natural width; never force them
  into `1fr` grid tracks or `width: 100%`. Filter toolbars use a wrapping flex row with
  `align-items: flex-end` so labels sit above controls and every control rests on one baseline.
- Text inputs, selects, date pickers and buttons in one toolbar share the density-aware field height
  (`--control-height`); segmented controls align to the same height. Standard desktop controls are
  34px high, while narrow screens and coarse pointers use a 44px touch target. Action buttons (apply/clear) sit in
  a dedicated trailing group that hugs content instead of stretching across a grid column.
- Raw `<button className="ds-button">` and unclassed `<input>`/`<select>` elements are not allowed
  in feature markup; use `Button`, `Input` and `Select` so loading, disabledReason and focus
  behavior stay consistent. Text areas use `Textarea`. The verifier rejects native controls that
  imitate DS classes, including variants, multiple classes and conditional class expressions;
  there are no per-file legacy exemptions for these replicas.

Alignment is owned by the shared component:

- Default: establish consistent edges, baselines, spacing and control heights before optical
  adjustment. If an icon's visible shape or a font's metrics still look off-center, correct the
  shared icon/component and verify its callers; do not accumulate page-local offsets. Numeric
  alignment and keyboard/pointer hit areas remain intact.
- Buttons, button icons, tabs and segmented options center their content without page-local fixes.
- Use `Button.leadingIcon` / `trailingIcon` for icons beside action labels, and `ButtonLink` for
  navigation with the same appearance and spacing. `ButtonLink` preserves anchor semantics and
  secures new-tab links with `noopener noreferrer`; feature code must not recreate button links.
- `FormField` defaults to stacked: a quiet label above a full-width control, followed by hint or
  validation only when needed. Forms, drawers and toolbars share this hierarchy. An intentional
  compact single-row field must opt into `layout="inline"`; pages may not recreate label order,
  font size or spacing in CSS (`feature-field-label-override`). Select and MultiSelect forward
  field hint/error associations to their focusable triggers.
- Select an existing entity with `Select`. Do not split one selection into a separate search input
  and dropdown. If a real option volume requires search, extend the shared selection component;
  free-text entry is a different contract and must not impersonate an entity identifier.
- Section and panel title rows use the public `SectionHeader`; feature code must not recreate
  `*__section-header`, `*__panel-header` or `.ds-heading-with-help` markup. `description` is exposed
  through the shared accessible help trigger, while `meta` is reserved for concise current context
  that must remain visible.
- Standalone button sets use `ActionGroup`. It hugs content, wraps without creating phantom empty
  columns, and owns start/end alignment; a feature grid must not make an action group fill a `1fr`
  track merely to position one button.
- Buttons share the density-aware field height and an 8px icon-to-label gap. Secondary buttons use a neutral fill and change tone
  on hover (the hover fill must differ from the default fill in both themes), primary and danger buttons use their semantic active fills, and
  ghost buttons remain borderless instead of turning into nested cards. Pressed states change
  tone and inset shadow without shifting layout; focus-visible always uses the shared focus ring.
- Action groups preserve DOM and visual order: supporting actions precede the single primary action,
  destructive actions remain semantically separate, and the primary action sits at the trailing edge.
- Contained tabs communicate selection with their shared tonal background, foreground and
  weight only. They must not stack a bottom underline or rail onto that contained selected state;
  one component uses one selection metaphor so the highlight does not visually compete with itself.
  A distinct shared underline-tab pattern may use a single selection line instead of a contained
  fill. Keyboard focus remains independently visible in either pattern.
- Split navigation rows use the public `SectionNav` component: the label stays horizontally at
  the start, metadata stays at the end, and both share one vertically centered row. Compact hints
  use the shared hover/focus disclosure; persistent explanatory hints use the `detailed` variant's
  second row. Feature and business code must not recreate `*__*-nav-item` buttons or their
  alignment CSS (`feature-owned-navigation-item`).
- Numeric table columns remain right-aligned and descriptive columns follow the DataTable column
  contract; visual centering must not erase business-data alignment.
- DataTable columns use content-driven automatic preferred widths by default, based on the header,
  header controls, semantic value type and sampled visible values. Feature screens may set a
  numeric `width`, `minWidth` or `maxWidth` only when the business meaning requires a stable bound;
  they must not recreate automatic sizing with page-local table CSS.
- Every DataTable header exposes the shared column-width resizer. Pointer drag and keyboard arrows
  set a manual width, double-click or Home restores that column's automatic width, and authenticated
  table personalization persists manual widths together with column order and sorting.
- A DataTable with `toolbar.columnToggle` exposes one fixed-size, internally scrolling column-settings
  Popover with a searchable pinned section and an ordinary section. Pinning moves a group immediately
  to the left prefix; in-place freezing keeps its base order and sticks when scrolled to the left.
  The two modes are mutually exclusive. Pinned order is saved separately from base `columnOrder`, so
  unpinning returns to the base order. Dragging and precise movement reorder within the current section
  without changing its fixed mode. Legacy left/right frozen layouts retain their meaning.
- Column-enabled table headers show names, active status indicators and one quiet ellipsis. Header and
  settings-row right-click/keyboard menus share sort, filter, fixed-mode, move and visibility actions.
  Legacy controlled single-sort owners that cannot represent no sort do not offer a clear-sort action.
  The settings footer owns the personal save action. Floating portals position before being shown;
  opening/focusing them must not scroll the page or resize the settings panel.
- Visibility changes apply immediately and are saved with order, widths, fixed modes and sorting.
  Linked `columnGroup` members move, freeze, pin and hide together in their declared internal order,
  including when older layouts are restored. A group containing `hideable: false` remains visible;
  operation columns and the final visible business group cannot be hidden. Restoring defaults applies
  the resolved system view, or the code defaults when no system view exists.
- Personal layouts take precedence over the system layout. Only administrators may set the
  shared default through the explicitly labelled layout menu; this must not overwrite other
  users' saved personal layouts. Imported-source column keys must remain stable across pages.
- FilterBar labels sit above their corresponding controls. Visible controls do not repeat their
  values as chips; summaries are reserved for explicitly collapsed conditions and describe the
  applied values. Dedicated submitted search has an explicit Search action and Enter support.
- Global floating launchers, including AI insights, mount outside page stacking and clipping
  contexts through the public `GlobalFloatingAction` seam. They remain below modal backdrops and dialogs.
- DataTable quick search belongs in the record toolbar beside view/export actions; a lone search
  trigger must never create a full-width control row. Column reorder handles and unfrozen pin
  controls are visually quiet until their header is hovered, focused, dragged, or shown on a
  non-hover device. They remain keyboard reachable and active frozen pins remain visible.
- Contextual table menus opened by pointer use the pointer coordinate as their floating anchor;
  keyboard activation uses the focused row or trigger as the anchor and restores focus on close.
- Frozen DataTable offsets follow the columns' rendered border-box widths, including browser layout,
  manual resizing and viewport changes; consecutive frozen columns must never overlap or leave gaps.
- At 720px and below, PageHeader actions stack to equal-width rows. At 640px and below, an odd
  final DataTable action spans the full row instead of leaving an unbalanced half row.
- Hovering a chart mark identifies its date/category, series and formatted value in the existing
  tooltip. Emphasize the matching tooltip row with a visible background and font weight; mute other
  rows while preserving their values. Moving between stacked segments at the same date must update
  the row immediately. Do not add a persistent current-data block, duplicate shop list or period
  navigation above the plot: scope belongs to the existing filters. Leaving the mark or changing
  filters clears stale emphasis. Hover emphasis must not rebuild chart options or reset zoom.
  Hidden series remain hidden and masked
  values must never be reconstructed for tooltips. Keyboard users can inspect date, series and value
  through a focusable chart and a transient in-plot detail; arrow keys move date/series, Home/End
  move to date endpoints and Escape/blur dismiss. Never restore a persistent duplicate data panel.
- Chart categorical palettes use clear blue, cyan, teal, orange and neutral anchors with balanced secondary
  colours; avoid muddy ochre/olive/brown combinations and purple/pink-heavy palettes. Keep stable series-to-colour assignments and
  pair colour with line styles, point symbols, names and values. Light/dark palettes remain defined in Design System tokens.
- Chart bars use solid fills with no outline in normal, emphasis or selection states. Distinguish
  active series by colour emphasis and dimming other series, never by adding a contrasting stroke.
  Stacked joins stay square; exposed ends use at most the compact inner radius.
- Sales overview uses `SummaryPanel` above the shared filters, with the trend immediately below
  the filters. The tinted primary column highlights the period amount (quantity when amount access
  is unavailable), then compact supporting metrics. The right column groups contribution rows,
  followed by a muted data-quality and update band. Show the data cutoff once beside a compact
  calendar-day count; do not repeat it in the metadata band. Values appear once within the summary.
- Read-only information panels that combine a primary identity or total with supporting facts use
  the same `SummaryPanel` hierarchy: primary information on the left, labelled `SummaryRow` details
  on the right, and `SummaryFact` provenance below. Goods summaries/details, product profiles and
  inventory summaries share this pattern through the public `@ds` interface. Use `primaryKind="identity"`
  for names/codes; never enlarge long identifiers as numeric KPIs. Keep maintenance actions working.
  Narrow panels stack primary information before details; do not hide metadata to make them fit.
  Use token-based tint, typography and light separators, without outlined or nested decorative cards.
  Missing data, valuation gaps, access limits and actionable warnings stay explicit. Navigation KPIs,
  tables and editing forms retain their own patterns; do not force them into a read-only summary.
- Supplementary definitions and calculation/provenance details use the label/title tooltips on
  `SummaryPanel`, `SummaryRow` and `SummaryFact`, available on hover, focus and tap. Material
  interpretation limits follow the always-visible surfaces in Information priority and secondary details.
- Navigation containers only expand/collapse their children. Only a leaf page navigates; clicking
  a group must not choose its first page. Use consistent indentation and subtle tree guide lines
  to connect child pages to their group; guide lines do not replace labels or disclosure state.
- Scope/filter surfaces use one continuous background with complete outer corners. Child fills must
  respect that silhouette; do not repair clipped corners by adding borders or decorative shadows.
- Workbench queues use the shared WorkbenchTasks list: task title, decision-relevant reason, actual
  count/unit and adjacent action. Do not repeat module labels, status badges or per-row scope when
  they add no decision value. Zero queues do not fill the page with empty cards; unknown/failed
  sources must stay visibly uncertain and never be described as verified zero work.
- When updating a legacy overview or queue, inspect other consumers and repeated markup of the same
  pattern; migrate at the shared component seam. Preserve actionable exceptions, permission limits
  and recovery paths while removing stale help panels, placeholder copy and duplicated metadata.
- Chart value labels must never collide and must never cover axes or neighbouring bars. Every
  category keeps its label: when slots are narrower than the label text, labels rotate upright
  (-90°) and the chart top margin grows to fit the longest sample (see `trendTotalLabelStep`
  and `TrendTotalLabelList`); roomy charts keep horizontal labels. If even rotated labels cannot
  fit, defer values to the tooltip instead of dropping labels silently.
- Dialog and drawer chrome must wrap long titles and actions without clipping or horizontal page
  overflow.
- Every scrollable surface must use `ds-scrollarea`; `ScrollbarsProvider` in the application root
  owns custom horizontal and vertical rails, including portals, the document and textareas.
  Native scrollbar UI is hidden. Rails overlay the viewport without taking up layout space:
  4px painted thumb, 16px hit band, minimum 32px draggable length, idle-hide after 700ms.
  Scrolling, approaching the rail and keyboard focus reveal feedback; wheel, touch scrolling,
  track clicks, pointer dragging and viewport keyboard navigation must remain available.
  DataTable wheel gestures choose one axis and pass unconsumed movement to eligible ancestors;
  contained overlays and body scroll locks remain boundaries. Touch tables keep native vertical
  scrolling and pinch zoom, with horizontal dragging handled separately. Touch input passes through
  visual rails to content; mouse input can still drag them on the same device. Column resize handles,
  editable controls, nested scrollports and text selection retain ownership of their own gestures.
  Render rails outside React-owned scroll content so listboxes and textareas retain valid semantics.
  No feature CSS may define native scrollbar selectors, colors, widths or reserved gutters.
  Form controls use public Design System components, never unstyled browser-native controls.

### Content acceptance and automated boundaries

#### Copy defaults and exceptions

Default: write concise, professional Simplified Chinese for the role performing the task. Use the
established business term consistently across labels, actions, statuses and errors. Action copy
names the action and, when context is insufficient, its object; do not replace distinct operations
such as “归档”, “作废” and “删除” with a vague shared verb. Fit the length to the control and task
without invented terms, unnecessary jargon or conversational filler.

- Persistent copy must help interpret data, choose safely or complete the next action. Remove a
  sentence when its removal changes none of those outcomes. Required scope, coverage uncertainty,
  estimation, permissions, validation, consequences and recovery guidance remain visible.
  Optional instructions and shortcuts use the relevant shared help/disclosure surface described
  below; required warnings must never be available only in a tooltip.
- Titles and labels carry context once. A loading label or empty-state title is not followed by
  the same message again, such as “暂无” plus “当前没有”. Descriptions add a cause, boundary,
  consequence or next step. Do not fill `description` merely because the component exposes it,
  or follow a page title with “查看…” / “管理…” when the actions already communicate that scope.
- Prefer concise values beside their labels: `数据更新 / 2026-08-14` rather than
  `更新状态 / 已更新至 2026-08-14`. Default to layout spacing or meaningful punctuation between
  metadata values, without decorative middle-dot (`·`) separators. Preserve value boundaries and
  accessible reading order; never simply concatenate values. Middle dots within source names,
  identifiers, quotations or other original business data are preserved, not globally stripped.
- Eyebrows and overlines are absent by default. Keep one only when it adds a category, workflow
  stage or context that the main heading does not express. A decorative English uppercase label
  repeating a Chinese heading is redundant; use typography and spacing for hierarchy.
- Routine freshness uses one quiet timestamp; delayed, stale or unavailable data exposes its
  actual condition. Refresh is secondary. Selected filters already express their scope, so do
  not repeat it in another strip. Operation results use section 6's feedback surfaces.
- Internal assurances about API checks, frontend/backend boundaries or implementation progress
  belong in engineering documentation. Show the actual access scope, failure or recovery action
  in the product. Integration configuration may still name an API or record ID when the user needs
  that information to configure it correctly.

#### Automated boundaries

- The UI scanner checks native form controls, explicit internal implementation reminders, matching
  literal title/description copy and misuse of persistent feedback. These are deterministic checks,
  not proof of prose quality, optical alignment or policy compliance. Reviewers use section 10's
  acceptance criteria on the rendered affected journey.
- Outside Design System, use `Input`, `Checkbox`, `Select`, `Textarea` and `FilePicker`; native
  `input`, `select` and `textarea` are rejected except semantic `input[type=hidden]`. Upload triggers
  cannot be recreated with `Input type="file"`; checkbox selection uses `Checkbox`, not `Input type="checkbox"`.
  File selection actions
  belong to `FilePicker`, not hidden page-local file inputs. Use `selectionDisplay="none"` for
  immediate upload actions that need same-file retries; the default summary mode retains native
  file selection for `required` validation and `FormData` and provides a reset action. Interactive
  cards and chart legends are separate button semantics; this rule does not silently approve them
  as general action buttons.
- Historical field wrappers have been migrated. Native wrappers around shared controls have no
  per-file allowance; new fields use `FormField` directly.

### Shared-control change ownership

| Concern | Owner | Required proof |
|---|---|---|
| Label/control order, text hierarchy, spacing, focus, error association | Design System component and tokens | Shared regression plus desktop/narrow and light/dark browser acceptance |
| Which employee, month, permission or source is valid | Backend workflow; Feature assembles the result | API regression for invalid, stale and unauthorized cases |
| Field labels, empty states, recovery and confirmation copy | Feature within this contract | Reviewer checks each persistent sentence and each confirmation for decision value |
| Container width, responsive arrangement | Feature through public component props | No label/foreground overrides; UI contract scan passes |

Changes to a shared default must inspect its callers and remove redundant local implementations.
Native `<label>` wrappers around shared text/selection controls are rejected by
`feature-owned-field-wrapper`, including import aliases and nested controls. All 154 recorded
legacy wrappers have been migrated, and the legacy allowance file and scanner bypass have been
removed. Business wrappers such as owner selection and quantity entry forward field identity,
hints and errors to their actual focusable control. Read-only facts remain presentation content;
checkbox choice labels and the two product matrix grids retain their distinct semantics.

New shared controls require a public `@ds` export, states/accessibility tests and a real caller;
do not add unused abstractions or page-specific variants to the catalog.
- Date ranges with complete-period shortcuts use the shared `DatePicker` range contract. A workflow
  may expose its relevant period set; supported complete periods include month, quarter, half-year
  and year, and every selection resolves to the exact first and last calendar day. Exact-range mode
  opens the calendar directly without an additional collapsed date layer. Compact period grids keep
  their full date boundaries in accessible names even when the visible option is abbreviated.

### Information priority and secondary details

Default: organize each task around its object, current state, primary action and supporting details.
Use established safe defaults and valid saved preferences to avoid repeated setup. Place necessary
choices beside the operation they govern, at the point the user expects to choose. Optional detail
may be disclosed progressively; decision-critical information stays visible.

An unresolved ownership, source conflict, access change or destructive consequence is an allowed
and required decision point. Do not guess business facts, interpret unknown data as zero, or bypass
backend validation to reduce clicks. A completed deterministic match needs no second acknowledgement;
`ConfirmDialog` names the unresolved choice or material consequence and its object once. Dangerous
actions retain section 7's confirmation requirements.

Choose the surface by the information's purpose:

| Information | Surface |
|---|---|
| Business name, product code, current status and primary task | Normal headings, labels and values |
| Data coverage, read-only scope, temporary calculation lifetime | Always-visible, unboxed `ContextNote` |
| Non-additive metrics or snapshot interpretation limits | `ContextNote tone="caution"` with an explicit boundary in text |
| Missing required data, actionable errors or destructive consequences | Visible `FeedbackNotice`, adjacent validation, or explicit confirmation |
| Optional instructions explaining an existing control | `InfoTooltip` / `SectionHeader.description` |
| Support error number, internal reference, audit payload, long source details, advanced filters | Explicitly opened `Disclosure` |
| Related metrics inside an existing panel | `KpiGroup` with `KpiCard`; default flat presentation, adaptive equal columns |

- `PageHeader.code` is for a meaningful business code, not a database primary key or import batch ID.
  Preserve business-identifying platform video/product numbers when needed to distinguish records;
  supplementary internal references belong in a labelled detail section. Disclosure changes
  presentation, never authorization, masking, exports or audit retention.
- `Disclosure` owns the trigger, expanded state, linked region, keyboard behavior, wrapping,
  reduced motion and `ds-scrollarea`. Its content is mounted only while open: keep form values in
  the owning workflow, outside the disclosure. Business code must not implement native
  `<details>/<summary>` or a second expandable-details visual language.
- Empty secondary queues may start collapsed. A loading failure, actionable pending work or a
  warning must stay discoverable without opening optional help; keep existing accessible region names.
- Technical enums (`daily`, `cents`, `observed_only`, aggregation keys) use an explicit business
  presentation map. Unknown values remain “待确认” or a safe unavailable state, never an invented
  success, amount, completeness claim or raw implementation string.
- Error copy is owned by `api/errorGuidance.ts`, not arbitrary server messages. Known business
  errors receive reviewed recovery guidance; unknown and server failures use a contextual fallback.
  `ErrorState.errorCode` is support detail, closed by default; error messages and retry remain visible.
- Summaries show a value once. Avoid empty grid columns, nested decorative KPI cards, repeated
  dates and long privacy or architecture declarations. Temporary calculations state their lifetime
  and exclusion from formal settlement in one visible sentence. Use the existing icon family,
  not emoji, for system feedback.
- Restricted KPI values use a compact mask within the same metric shape, not a page-sized
  permission panel. Full-page access failures continue to use `NoPermissionState`.
- `ContextNote` is static context (`role="note"`), without a live announcement, icon, filled box or
  fixed height. It keeps the short title and body in one text flow; `caution` adds only a small
  leading rule. Required coverage and aggregation limits stay visible. Actionable failures and
  unknown warnings must not be demoted into optional disclosure or static helper text.

Verification: exercise disclosure expand/collapse and keyboard activation, preserve input values
across collapse, inspect long labels at narrow widths, confirm sensitive values stay masked, and run
the UI contract scanner. The two specialized product matrix tables remain the sole bounded raw-table
allowance; this exception does not extend to their input controls.

## 5. Overlay And Motion Contract

Overlay behavior is centralized infrastructure; feature screens must consume it rather than recreate it.

Required infrastructure:

- `Portal`: mounts top-layer UI outside page flow; only Design System infrastructure owns it.
- `GlobalFloatingAction`: mounts a persistent viewport launcher outside page clipping and stacking
  contexts at the dropdown layer, below modal backdrops and dialogs.
- `Presence`: keeps closing overlays mounted until exit animation completes.
- `FocusTrap`: traps tab flow in modal surfaces and restores focus to the trigger on close.
- `OverlayManager`: owns stacking, body scroll lock, Escape handling, outside-click policy, and top-layer ordering.
- `useReducedMotion`: disables nonessential animation when `prefers-reduced-motion: reduce`.

Modal size is chosen from content density and must not be page-local width CSS:

| Size | Use when | Geometry |
|---|---|---|
| `md` | Confirmation, compact viewing, or a short form | 640px maximum width, content-driven height |
| `lg` | A multi-field form or import setup without a result grid | 960px maximum width, content-driven height |
| `workspace` | Dense mapping, comparison, preview table, or another task that needs both axes | 1280px maximum width and a bounded workspace height |

Callers may move to a denser size when the workflow reveals a mapping grid or preview table. They
must not reserve a fixed workspace for a compact summary, and must not squeeze a multi-field import
setup into `md`. The same workflow state uses the same size across entry points.

`DetailDrawer` follows the same `lg` and workspace geometry. A form with section navigation
and a directory table uses workspace layout. Its content is the named `detail-drawer` inline-size
container: nested layouts must adapt to the available content width, not only viewport breakpoints.
Keep the header and footer visible and place long workspace content in a bounded `ds-scrollarea`.

Overlay state shape:

```ts
type OverlayState = 'opening' | 'open' | 'closing';

type OverlayProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialFocusRef?: React.RefObject<HTMLElement>;
  returnFocusRef?: React.RefObject<HTMLElement>;
};
```

Default: use motion only to explain a state change, preserve spatial context or acknowledge an
action. Decorative transitions are absent; direct control feedback remains prompt. Use the existing
role below rather than applying a universal `ease-out` / 250ms setting. A new role or a justified
timing exception belongs in Design System, with its affected callers and reduced-motion behavior
verified together. It does not introduce a page-local timing override.

Motion roles:

| Role | Enter / change | Exit | Notes |
|---|---:|---:|---|
| press, switch, tab indicator, chevron | 90ms | 90ms | immediate state acknowledgement; transform/color only |
| hover and focus | 120ms | 120ms | no layout shift |
| tooltip, popover, dropdown and combobox | 140ms | 100ms | 4px directional fade/slide; positioned before motion starts |
| dialog and confirmation | 160ms | 120ms | backdrop fade + panel scale 0.985 to 1; must trap focus |
| drawer | 200ms | 160ms | horizontal slide preserves list context |
| feedback and toast | 160ms | 120ms | feedback never delays the completed action |
| page | 240ms | none | subtle fade only; route changes do not wait for exit motion |
| loading | 800ms spinner / 1200ms skeleton | none | the only allowed loop animations; all become static under reduced motion |

Entering uses the deceleration token and exiting uses the faster acceleration token. Callers choose
the named `Presence` preset (`floating`, `overlay`, `drawer` or `feedback`) instead of supplying
page-local timing. Motion may animate opacity and transform; disclosure layout is owned by a shared
Design System component and must not be reimplemented with page-local height animation. Continuous
decorative motion, staggered table rows, bouncing controls and scroll-driven effects are prohibited.

All overlays must expose `data-state="opening|open|closing"` and must support both the operating
system preference and the account-level `data-reduce-motion="true"` preference. Page entry motion
is opacity-only: it must not translate content or make table rows and charts cascade into place.

## 6. Feedback, Loading, And Validation Contract

Feedback is one Design System capability with different presentation surfaces. A feature chooses a
surface by how long the information must remain visible and where the user can resolve it.

| Situation | Required surface | Lifetime and behavior |
|---|---|---|
| Brief operation result that does not block the next action | `notification.*` / `useNotification` | Top-right floating stack; newest item is placed first and terminal tones auto-dismiss |
| Existing workflow whose operation result is still held in React message state | `OperationNotification` | Declarative migration adapter into the same top-right stack; renders no page-flow box; new event handlers still use `notification.*` |
| Result or warning the user must explicitly know before continuing | `acknowledgement.*` / `AcknowledgementDialog` | Centered floating `alertdialog`; never auto-dismisses and closes only by confirm, close, Escape or backdrop |
| Long operation that may complete after navigation | app `beginAppOperation(...)`, then handle `update` / `dismiss` | Persistent until updated or dismissed; one stable ID/dedupe key |
| Static data scope, permissions or interpretation context | `ContextNote` | Inline and always visible; no notification semantics or decorative warning icon |
| Page or workflow condition requiring attention or recovery | `FeedbackNotice` | Inline while the condition holds; may include one contextual action; never used only to announce a completed operation |
| Page, panel or resource loading | `LoadingState` | Visible loading label, `aria-busy`, skeleton or progress |
| Page or resource loading failure | `ErrorState` | Inline error plus retry or recovery action |
| Field validation | `FormField` | Adjacent error, `aria-invalid`, `aria-errormessage`; never Toast-only |
| Button submission | `Button loading` | Disables duplicate submission and replaces the label with a spinner and loading label |

Notification tones are `success`, `error`, `warning`, `info`, and `loading`.
`FeedbackNotice` accepts only `info`, `warning` and `error`; it has no progress API.
Use `LoadingState` for region loading and the operation notification controller for long-running actions.

Persistent FeedbackNotice surfaces use a neutral background with a semantic leading border and
one small icon. A large tinted box is not the default way to distinguish a warning. ContextNote
uses the separate static tones `neutral` and `caution`; it is not an operation-notification API.

- Error notifications use assertive `role="alert"` semantics. Other notifications use polite
  `role="status"` semantics. Feature code must not choose or override these roles.
- Loading notifications are persistent by default. Updating them to a terminal tone starts the
  terminal tone's normal timeout.
- Notifications support stable IDs, dedupe keys, update, dismiss, one optional action and
  determinate or indeterminate progress.
- The visible region is bounded. Queueing, deduplication, timers and exit presence belong to the
  feedback controller/provider, not to a page.
- Transient notifications are fixed to the top-right viewport edge. Feature and business code must
  not choose another position, add a local notification container or render them inside page flow.
- Acknowledgements are queued and shown one at a time above the active window or component overlay.
  They trap focus, default focus to the acknowledgement action, use `role="alertdialog"`, and must
  never start a timer. Confirm, close button, Escape and backdrop are all explicit acknowledgement.
- Choose `notification` for ordinary saved/copied/refreshed results. Choose `acknowledgement` only
  when missing the message can cause a wrong next action, data overwrite, irreversible consequence,
  or when a modal-local failure has to be read before retrying. Do not use `FeedbackNotice` as a
  substitute for either floating surface.
- `OperationNotification` is the only permitted bridge for legacy mixed-purpose message state. It
  owns no visual box and exists to remove state-driven operation feedback from page layout while an
  owning workflow is separated into event-driven `notification` calls and specifically named
  persistent conditions.
- API errors are normalized in `app` through an Adapter before they enter Design System. Design
  System must not import `api`, understand `ApiError`, expose backend messages by default, or own
  navigation.
- `showToast` and `ToastProvider` exist only as compatibility aliases while callers migrate. New
  Design System consumers use `notification` or `useNotification`; feature-side API operations use
  the `app/feedbackAdapter` seam so backend errors are normalized before presentation.

Loading is never represented only by disabled controls, an empty panel, a Chip or a bare skeleton.
Every page/region load has a user-visible label. Determinate progress uses a numeric `Progress`
value; indeterminate progress, spinner and skeleton are the only permitted continuous animations
and must become static when reduced motion is active.

Every released page must define and validate the applicable state matrix:

1. Initial loading.
2. Empty data.
3. Resource error and retry.
4. Field validation.
5. Submission in progress.
6. Success and failure result.
7. Permission, masking and applicable read-only historical snapshot states; month close must not introduce a write lock.
8. Modal/menu keyboard behavior.
9. Narrow viewport, dark theme and reduced motion.

Reserved placeholder routes only require navigation, permission and empty-state validation.
Preview routes follow the same matrix as released routes when their business component is active.

## 7. Business UI Rules

These rules are non-negotiable because they protect business meaning:

- Money, cost, price, profit, commission, and fee values use `MoneyText` or a business component wrapping it.
- Percent and ratios use `PercentText`; growth/trend coloring must not be applied to neutral share-of-total ratios.
- Quantity uses `QuantityText`; date/time uses `DateText`.
- Preserve business precision when moving values into `KpiCard`: use the shared
  `maximumFractionDigits` option on `KpiCard`, `MoneyText` and `QuantityText` for up to six
  decimal places. Keep missing values as `null` (displayed as `—`), not zero. Signed money
  adjustments use `signed`; pages must not rebuild currency formatting to recover precision.
- Business status uses `StatusBadge`; page-local color badges are not allowed. Every state uses
  one meaningful filled icon with semantic text, without a leading dot or border. `DataTable`
  cells automatically use `presentation="inline"`, including custom cell renderers. Standalone
  content defaults to `presentation="soft"`: a small-radius tonal rectangle. An explicit
  presentation may override the context. Preserve status values, labels and click behavior.
- Functional icons use the public `Icons` namespace from `@ds`. The private
  `design-system/icons` catalog owns third-party SVG imports and semantic aliases. Use filled
  glyphs by default; directional and simple action symbols use the catalog's bold variant.
  Keep selected/unselected and loading behavior, accessible names and decorative semantics.
  Do not import icon libraries directly outside this catalog. Data-driven charts and maps
  retain their own SVG rendering; they are not functional icon assets.
- Sensitive fields use masking (`••••` or domain-specific masked primitive) unless the current viewer has the matching field-view permission.
- Month-close history is read-only and does not disable normal write entry points. Legacy lock POST remains unavailable; `SETTLEMENT_MONTH_LOCKED` uses ordinary fallback guidance without a month-lock-specific retry action (`frontend/src/api/__tests__/errorGuidance.test.ts:15–19`). Preserve unrelated permission, validation, version, refund-attribution and manual-reconciliation conflict guards, including their valid 409 responses.
- Dangerous actions use `ConfirmDialog`; high-risk actions include typed confirmation and audit copy.
- Business objects default to archive, deactivate, void or auditable adjustment as their domain permits. Physical deletion is available only for archived, unreferenced/draft data confirmed by the backend and a second explicit confirmation, as defined in `AGENTS.md`. Do not introduce reverse-close or unlock workflows through UI governance.

## 8. Deprecated Patterns

Deprecated patterns must not be introduced in new work. Existing instances should be removed when a
change touches the owning area and focused regression coverage can be added.

| Deprecated pattern | Replacement | Removal timing |
|---|---|---|
| Page-local modal/drawer/popover/dropdown/tooltip CSS and event listeners | Overlay infrastructure + Modal/Drawer/Popover/DropdownMenu/Tooltip | When the owning screen changes |
| `open ? <Dialog/> : null` without closing state | `Presence` + `data-state` exit animation | When the owning overlay changes |
| `window.alert`, `window.confirm` or `window.prompt` | Feedback, ConfirmDialog or PromptDialog | Immediately |
| Page-local operation success/error/loading notices | `notification`, `acknowledgement`, or a specifically named persistent condition | When the owning workflow changes |
| Bare skeleton, disabled-only or Chip-only loading | LoadingState, Progress or Button loading | When the owning async state changes |
| Direct feature import of ToastStore, `createPortal`, or low-level `Portal` | Feedback public API, Design System overlay, or `GlobalFloatingAction` for persistent launchers | Immediately |
| Page-local segmented controls, adjacent peer buttons, or paired primary/secondary buttons whose variants encode the selected mode | Sliding-pill `SegmentedControl` primitive | When the owning form changes; statically recognizable adjacent pairs are rejected by `verify-ui-contract` |
| Page CSS mutating app-shell layout (`body:has(...) .ds-app-shell/.ds-sidebar/.ds-app-content`) | Shell-owned narrow-viewport behavior | Immediately |
| Hard-coded color, px font-size, motion timing or off-scale z-index in feature/business CSS | Tokens and declared chart/status custom properties | Immediately |
| Root-level `.ds-*` selectors in feature/business CSS, or `ds-*` classes on feature markup | Scope overrides under a feature-owned class; `ds-` is the DS namespace | Immediately |
| Raw `<button className="ds-button">` or unclassed `<input>`/`<select>` in feature markup | `Button`, `Input`, `Select` primitives | Immediately |
| Page-local table markup for business data | `DataTable` | When the owning list changes |
| Page-local money/percent/date/quantity formatting | value primitives | When the owning value display changes |
| Page-local status colors or custom badges | `StatusBadge` + status map | When the owning status changes |
| Native `input[type=date|month|week|time|datetime-local]` or those types passed through `Input` | `DatePicker` public interface | Immediately |
| Production imports below `@ds/*` | Public `@ds` interface | Immediately |
| Undeclared motion variables like `--duration-fast` / `--ease-standard` | `--motion-duration-*` / `--motion-easing-*` | Immediately when encountered |
| Route-specific `replaceState` and `scrollIntoView` navigation | URL state helpers + router/module registry | When the owning route changes |
| UI hiding sensitive columns entirely | stable table shape + masked values | When the owning table changes |

## 9. Current Implementation Map

The original migration phases are complete enough that this file now describes ownership, not a
future build order. The differences listed below remain explicitly separate from the target policy.

- `frontend/src/design-system/primitives`: controls and value primitives.
- `frontend/src/design-system/overlays`: portal, focus, dialog, drawer, popover, dropdown and toast behavior.
- `frontend/src/design-system/feedback` or the feedback exports in `overlays`: notification
  controller/provider and compatibility aliases. It owns no API or feature semantics.
- `frontend/src/design-system/components`: shared blocks including DataTable and its preference seam.
- `frontend/src/design-system/patterns`: approved page skeletons.
- `frontend/src/business-components`: reusable business modules such as ImportWizard,
  DealerPricePanel and SalesUnitFormControls.
- `frontend/src/features`: business screens grouped by center.
- `frontend/src/app`: route registry, application composition and production Adapters.

Production callers import Design System values and types only from `@ds`. The root barrel is the
external seam; paths such as `@ds/components`, `@ds/primitives` and `@ds/layout/Sidebar` are
implementation details and must not be used outside Design System. `Input` intentionally excludes
browser-native temporal input types so calendar behavior, formatting, constraints, keyboard access
and cross-browser rendering stay local to `DatePicker`.

When Design System needs application behavior, define the smallest interface at the Design System
seam and inject an Adapter from `app`. It must not import API services or application composition.
Current examples are `AppNavigationAdapter` and `TablePreferenceAdapter`.

### Current implementation differences

The 2026-10-24 implementation raises the compatibility token `--font-size-2xs` to 12px,
synchronizes runtime and design tokens, and raises the two explicit 10px ECharts labels to 12px.
Token and UI scanners reject sub-12px typography tokens, CSS font sizes and local font-size
variables. The UI scanner also checks numeric sizes in direct EChart text configurations and
inline styles; dynamic or cross-file chart options still need runtime review. The legacy token
name remains to avoid breaking callers; it no longer denotes a
smaller size than `--font-size-xs`.

System-authored frontend metadata now uses labels, layout spacing, brackets or meaningful
punctuation instead of decorative middle-dot separators. Source names, identifiers and API data
are preserved. The PermissionMatrix compatibility parser still recognizes a legacy backend label
prefix; this is input handling, not a displayed separator. Required AI provenance, coverage,
permission and trial-calculation boundaries remain visible. Historical month-close records do not
mark the current profit page as locked, and product details no longer show a fictitious month-close
maintenance restriction when the product API supplies no such state.

Mechanical scans do not establish visual quality, wording, typography level count or all dynamic
chart settings. Rendered acceptance is still required for affected journeys. Complex product
views retain distinct KPI value and identity scales alongside dense field text, as allowed by the
typography exceptions. The existing semantic color palette and role-based motion remain valid;
Radix adoption and a global border or animation replacement are not prerequisites for compliance.

### Bounded specialized-grid allowance

`ProductDetailPage` currently owns two editable cost/price matrix grids. They are spreadsheet-style
authoring surfaces, not ordinary business lists, and are the only bounded raw-table allowance:
`scripts/verify-ui-contract.mjs` caps that file at two. This is a migration boundary, not a template.
No other feature may add raw table markup. A third sheet or reuse on another page requires first
extracting a tested Business Component with keyboard, validation, permission, loading and narrow
viewport contracts.

Implementation sequencing, high-conflict files, independent review and release gates are centralized
in [`docs/development-standards.md`](docs/development-standards.md). They are intentionally not
duplicated in this UI contract.

## 10. Acceptance Checklist

For a documentation-only change, verify rule consistency, links and the distinction between policy
and implementation status, and run the project-required checks. It does not require starting a
business preview or claiming visual acceptance. For UI changes, all applicable items below must
pass; report static checks, automated tests, local interaction evidence and unverified items separately.

Record any allowed exception with its component/journey, reason and actual acceptance evidence.
Use representative data, including long Chinese names, missing values, permission limits and errors
where relevant. Inspect desktop/narrow layouts and both themes; inspect reduced motion for motion
changes. Shared default changes must include affected callers, not only an isolated component.

| Concern | Acceptance evidence |
|---|---|
| Copy and hierarchy | The current object, state and next action are identifiable; each persistent sentence and retained eyebrow contributes distinct decision value. Labels, statuses and actions use consistent business terms. Required boundaries and recovery remain visible. |
| Separators and original data | Authored metadata retains clear value boundaries and accessible reading order under the copy default. Source names/identifiers and business meaning are unchanged. |
| Typography | Inspect resolved text sizes and roles, not only variable names. New copy meets the size policy; extra levels have a stated purpose. At 200% zoom, text remains readable and controls usable without loss of required content or actions. |
| Color | Check actual foreground/background pairs and essential marks across applicable default, hover, selected, focus, loading and disabled states in both themes. Meet the contrast policy; status and chart meaning do not depend on hue alone. |
| Alignment and surfaces | Baselines, optical centering, numeric alignment and nested corner insets are balanced. No unintended gaps, clipping or page-level horizontal overflow. Borders, semantic rails and elevation each have a role; any hairline remains distinguishable on supported displays and zoom levels. |
| Motion | Use the shared role/preset with its entry and exit behavior. Feedback does not delay the action or shift layout; decorative motion is absent, and OS/account reduced-motion settings work. |
| Decisions and disclosure | Walk the affected task: defaults do not assume unknown business facts, choices occur beside their operation, and required confirmations remain. Keyboard/touch users can reach optional help; disclosure preserves form values, permissions and recovery context. |

Structural and regression checks:

- New UI belongs to a declared layer.
- New pages use an approved Page Pattern.
- No new page-local overlay, dropdown, tooltip, table, value formatter, or status badge is introduced.
- Every touched asynchronous state has a visible loading label and uses LoadingState, Progress or
  Button loading according to the state matrix.
- Brief operation results use the top-right notification stack; must-read outcomes use the centered
  acknowledgement surface; persistent page conditions use FeedbackNotice; field and resource
  errors retain their local recovery context.
- Keyboard access exists for overlays, menus, tabs, dialogs, and high-frequency workflows touched by the change.
- Sensitive values remain masked unless matching permissions exist.
- Month-close history remains readable; UI does not reinstate month-based write blocking, lock/unlock actions or retry guidance. Unrelated valid backend 409 protections remain intact.
- Tests cover newly introduced shared behavior.
- Radius roles follow the structural scale; no production CSS introduces a hard-coded non-zero radius.
- Feature and business CSS introduces no hard-coded color, px font-size, motion timing or off-scale
  z-index; the scanner rules `feature-hardcoded-color`, `feature-raw-font-size`,
  `feature-motion-literal` and `feature-z-index-scale` pass.
- No feature or business CSS selects `.ds-app-shell`, `.ds-sidebar` or `.ds-app-content`, and no
  root-level `.ds-*` selector or feature-owned `ds-*` class is introduced
  (`feature-shell-layout-override`, `feature-unscoped-design-system-class`).
- Multi-row grid containers that can be stretched by a taller sibling declare `align-content: start`.
- Filter bars and toolbars keep hug-content controls at natural width on one baseline, with action
  buttons grouped at the trailing edge.
- Scrollable popovers, menus, calendars, tables and overlays use `ds-scrollarea`; both axes use
  the project-owned auto-hiding rails. No browser-native scrollbar UI or permanent gutter is visible.
- Sidebar current pages use one row-level highlight without a competing dot or luminous marker.
- Temporal values are selected through `DatePicker`; no production caller uses a browser-native
  date/month/week/time/datetime-local picker or imports below the public `@ds` interface.
- `scripts/verify-architecture.mjs` accepts the dependency graph with no unplanned exception.
- `scripts/check-all.sh` and Compose config pass.
- Required independent review is complete or its blocker is reported.
