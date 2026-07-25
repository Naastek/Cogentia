# Cogentia UI System Contract

> Status: Current living contract after the UI System 2.0 convergence.
> Audience: Codex agents, frontend engineers, reviewers.
> Authority: This file governs how new UI is planned and extended. It complements the frozen design baseline in `docs/design/*` and the IA plan in `docs/ux-v2/*`; it does not replace backend security, RBAC, masking, audit, or month-close lock rules.

## 1. Purpose

Cogentia is a dense internal Retail Business OS. New UI must grow from stable product semantics, not from page-local styling choices.

The UI system is therefore a contract:

- Pages compose approved shell, patterns, components, and business primitives.
- Components express shared interaction semantics: states, permissions, masking, overlays, keyboard access, and motion.
- Business values use shared display primitives so money, cost, profit, commission, status, date, and quantity never drift across pages.
- Backend remains authoritative for permissions, sensitive masking, month-close locks, audit logs, validation, and transactions. Frontend UI may guide users, but it must not become the security boundary.

## 2. Layering Model

All new UI must belong to exactly one layer before implementation starts.

| Layer | Responsibility | Examples | Must not contain |
|---|---|---|---|
| App Shell | Stable authenticated chrome | Topbar, Sidebar, page outlet, overlay root | Business data fetching, page-specific branching, permission semantics |
| Foundations | Design constants and global primitives | tokens, typography, spacing, radius, shadow, z-index, motion roles | Page-specific CSS constants |
| Interaction Infrastructure | Shared behavior for overlays and animation | Portal, Presence, FocusTrap, OverlayManager, reduced-motion helpers | Business-specific copy or workflows |
| UI Primitives | Small reusable controls | Button, Input, Select, Checkbox, Switch, SegmentedControl, Panel, Chip | Feature-specific data loading |
| Design System Components | Cross-page UI blocks | DataTable, FilterBar, Tabs, Modal, Drawer, Popover, DropdownMenu, Toast, ConfirmDialog | Feature-only table/modal variants |
| Business Components | Domain semantics reused across pages | MoneyText, PercentText, QuantityText, DateText, StatusBadge, PermissionMask, ImportWizard, PermissionMatrix, ProfitWaterfall | Generic styling without business meaning |
| Page Patterns | Approved page skeletons | ListPage, ObjectDetailPage, AnalyticsPage, WorkflowPage, SettingsPage | Endpoint-specific implementation details |
| Feature Screens | Business assembly | Product, Sales Unit, Sales Import, Month Close, Profit, Inventory, System | New visual language, custom overlays, custom value formatting |

Rule: if a page needs a UI element that already exists at a lower layer, it must reuse it. If the element does not exist, first decide which layer owns it, then implement it there.

## 3. Shell And Routing Contract

The authenticated application must converge on a thin shell plus a module registry:

- `AppShell` owns only layout chrome: Topbar, Sidebar, content outlet, overlay slot, responsive/collapsed layout.
- `AuthenticatedShell` owns session context, runtime permissions, account dialogs, password reset dialogs, global alerts, and month-close runtime display.
- A module registry is the single source for centers, pages, permissions, page type, route matching, legacy redirects, and URL state contracts.
- Topbar month-close status is always visible after login; pages do not decide whether it exists.
- Old routes use client-side replace redirects. Do not claim HTTP 301 unless server config is separately changed.
- Unknown route renders NotFound. Direct URL without permission renders NoPermissionState.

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
| WorkflowPage | Stepper or staged sections, validation panel, result table, explicit confirm action | sales import, month close |
| SettingsPage | Sectioned forms, permission guard, audit hint, save confirmation | permissions, API keys, business rules |

Page-level anti-patterns:

- No private PageHeader + FilterBar + DataTable layout when a Page Pattern exists.
- No page-local `<table>` for business lists.
- No page-local modal, drawer, dropdown, popover, or tooltip implementation.
- No page-local value formatting for money, percent, quantity, date, status, sensitive fields, or masked values.
- No decorative animation, gradient/orb background, marketing hero, or page-specific visual theme.

## 5. Overlay And Motion Contract

Overlay behavior is centralized infrastructure; feature screens must consume it rather than recreate it.

Required infrastructure:

- `Portal`: mounts top-layer UI outside page flow.
- `Presence`: keeps closing overlays mounted until exit animation completes.
- `FocusTrap`: traps tab flow in modal surfaces and restores focus to the trigger on close.
- `OverlayManager`: owns stacking, body scroll lock, Escape handling, outside-click policy, and top-layer ordering.
- `useReducedMotion`: disables nonessential animation when `prefers-reduced-motion: reduce`.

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

Motion roles:

| Role | Default intent | Notes |
|---|---|---|
| hover | 120-140ms color/background feedback | no layout shift |
| tooltip | 80-120ms fade/2px slide | pointer and keyboard triggers |
| popover/dropdown | 140ms fade/2px slide | includes positioning and outside click |
| dialog | backdrop fade + panel scale 0.98 to 1 | must trap focus |
| drawer | 200ms horizontal slide | preserves list context |
| page | subtle fade only | no large spatial motion |
| skeleton | 1200ms shimmer | only allowed loop animation |

All overlays must expose `data-state="opening|open|closing"` and must support reduced motion.

## 6. Business UI Rules

These rules are non-negotiable because they protect business meaning:

- Money, cost, price, profit, commission, and fee values use `MoneyText` or a business component wrapping it.
- Percent and ratios use `PercentText`; growth/trend coloring must not be applied to neutral share-of-total ratios.
- Quantity uses `QuantityText`; date/time uses `DateText`.
- Business status uses `StatusBadge`; page-local color badges are not allowed.
- Sensitive fields use masking (`••••` or domain-specific masked primitive) unless the current viewer has the matching field-view permission.
- Month-close locked state disables write entry points in UI, but backend 409 remains the authoritative guard.
- Dangerous actions use `ConfirmDialog`; high-risk actions include typed confirmation and audit copy.
- Physical delete is not a UI action for business objects. Use archive, deactivate, void, reverse close, or adjustment records.

## 7. Deprecated Patterns

Deprecated patterns must not be introduced in new work. Existing instances should be removed when a
change touches the owning area and focused regression coverage can be added.

| Deprecated pattern | Replacement | Removal timing |
|---|---|---|
| Page-local modal/drawer/popover/dropdown/tooltip CSS and event listeners | Overlay infrastructure + Modal/Drawer/Popover/DropdownMenu/Tooltip | When the owning screen changes |
| `open ? <Dialog/> : null` without closing state | `Presence` + `data-state` exit animation | When the owning overlay changes |
| Page-local segmented controls or mode switches | `SegmentedControl` primitive | When the owning form changes |
| Page-local table markup for business data | `DataTable` | When the owning list changes |
| Page-local money/percent/date/quantity formatting | value primitives | When the owning value display changes |
| Page-local status colors or custom badges | `StatusBadge` + status map | When the owning status changes |
| Undeclared motion variables like `--duration-fast` / `--ease-standard` | `--motion-duration-*` / `--motion-easing-*` | Immediately when encountered |
| Route-specific `replaceState` and `scrollIntoView` navigation | URL state helpers + router/module registry | When the owning route changes |
| UI hiding sensitive columns entirely | stable table shape + masked values | When the owning table changes |

## 8. Current Implementation Map

The original migration phases are complete enough that this file now describes ownership, not a
future build order.

- `frontend/src/design-system/primitives`: controls and value primitives.
- `frontend/src/design-system/overlays`: portal, focus, dialog, drawer, popover, dropdown and toast behavior.
- `frontend/src/design-system/components`: shared blocks including DataTable and its preference seam.
- `frontend/src/design-system/patterns`: approved page skeletons.
- `frontend/src/business-components`: reusable business modules such as ImportWizard,
  DealerPricePanel and SalesUnitFormControls.
- `frontend/src/features`: business screens grouped by center.
- `frontend/src/app`: route registry, application composition and production Adapters.

When Design System needs application behavior, define the smallest interface at the Design System
seam and inject an Adapter from `app`. It must not import API services or application composition.
Current examples are `AppNavigationAdapter` and `TablePreferenceAdapter`.

### Files with high conflict risk

Only the top-level integrator should edit these during one multi-worker change set:

- `frontend/src/App.tsx`
- `frontend/src/app/routes.ts`
- `frontend/src/design-system/layout/Sidebar/reservedCenters.ts`
- `frontend/src/design-system/layout/Sidebar/Component.tsx`
- `frontend/src/design-system/index.ts`
- `frontend/src/design-system/components/index.ts`
- `frontend/src/design-system/primitives/index.ts`
- `frontend/src/design-system/styles.css`
- `frontend/src/design-system/tokens/tokens.css`
- `frontend/src/features/core/CorePages.tsx`
- `frontend/src/features/product/ProductDetailPage.tsx`

Parallel workers may edit disjoint feature directories only after the top-level integrator has
identified shared files and merge points.

## 9. Multi-Agent Execution Rules

The repository-level orchestration rules in `AGENTS.md` are authoritative. Parallel work is optional
and only justified for independent workstreams whose write sets are disjoint.

Recommended pattern per multi-worker change:

1. Main agent owns branch, shared exports, global styles, route registry, and final integration.
2. Explorer agents are read-only and can run in parallel before implementation.
3. Worker agents receive a narrow write scope and must state changed files in their final report.
4. Workers must not revert or overwrite other changes.
5. After worker completion, main agent reviews diffs before running tests.
6. Material, risky or multi-file changes receive a fresh independent review when practical.

Do not run concurrent workers against the same large file. Workers must not spawn nested workers.
Model/provider names are not part of this UI contract.

## 10. Review, Commit, And Deployment Gates

Every implementation change must finish with:

```bash
bash scripts/check-all.sh
POSTGRES_PASSWORD=verification-only-password \
AUTH_SECRET=verification-only-auth-secret-32-characters-minimum \
docker compose -f docker-compose.staging.yml config --quiet
```

Additional gates:

- Dependency, Docker, or runtime changes require `bash scripts/staging-build.sh`.
- `npm audit` must remain 0 vulnerabilities.
- Architecture scan must report zero unplanned exceptions and zero dependency cycles.
- Material shell, routing, overlay, permission, sensitive-data, month-close or deployment changes
  require independent review under `AGENTS.md`.
- Review findings must be addressed before commit unless explicitly documented as non-issues.

Commit and deployment:

- Do not deploy unreviewed commits.
- Pre-staging deployment is Git based: push reviewed code, fast-forward the existing deployment
  branch, then fast-forward the server checkout and run `bash scripts/staging-up.sh`.
- Backend, database or live data-flow changes require a verified PostgreSQL custom-format backup
  (`scripts/backup-postgres.sh`) before restart. Pure frontend changes do not create a database backup.
- Do not write server addresses, secrets, ports, Nginx snippets, or private server notes into this repository.

## 11. Acceptance Checklist

A change is not done unless all applicable items are true:

- New UI belongs to a declared layer.
- New pages use an approved Page Pattern.
- No new page-local overlay, dropdown, tooltip, table, value formatter, or status badge is introduced.
- Motion uses declared `--motion-*` tokens and respects reduced motion.
- Keyboard access exists for overlays, menus, tabs, dialogs, and high-frequency workflows touched by the change.
- Sensitive values remain masked unless matching permissions exist.
- Month-close locked writes are disabled in UI, with backend 409 still untouched.
- Tests cover newly introduced shared behavior.
- `scripts/verify-architecture.mjs` accepts the dependency graph with no unplanned exception.
- `scripts/check-all.sh` and Compose config pass.
- Required independent review is complete or its blocker is reported.
