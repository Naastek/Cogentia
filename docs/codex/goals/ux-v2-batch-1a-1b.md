# Codex Goal｜UX Architecture v2 Batch 1A + 1B

> Repo path: `docs/codex/goals/ux-v2-batch-1a-1b.md`
>
> **历史文档 / 已被取代：** 本文件保留用于追溯早期 Batch 1A/1B 实施过程，不能再作为当前实现输入。当前顶级 IA 以 `docs/ux-v2/01-revised-information-architecture.md` v2.2 和 `docs/ux-v2/10-implementation-precedence-addendum.md` 为准：共 8 个顶级中心，成本与利润、业绩与提成归入工作台，客户与业务来源归入销售运营。后续代理不得按下文旧版“11 中心”清单回退代码。

## Goal

Implement the frozen UX Architecture v2 global foundation before any business-page redesign:

```text
Batch 1A: information architecture, navigation, routes
Batch 1B: shared interaction infrastructure
```

Do not implement Batch 2–6 in this goal.

## Required reading

Read before modifying code:

```text
retail_ops_prd_v1.0_for_design.md
docs/ux-v2/00-readiness-check.md
docs/ux-v2/01-revised-information-architecture.md
docs/ux-v2/02-page-taxonomy.md
docs/ux-v2/03-interaction-surface-matrix.md
docs/ux-v2/04-filter-taxonomy.md
docs/ux-v2/05-route-and-drilldown-model.md
docs/ux-v2/06-key-page-wireframes.md
docs/ux-v2/07-current-to-target-delta.md
docs/ux-v2/08-codex-implementation-batches.md
docs/ux-v2/09-decision-log.md
docs/ux-v2/10-implementation-precedence-addendum.md
docs/design/01-design-contract.md
docs/design/03-component-spec.md
```

If documents conflict, follow the precedence addendum.

## Preflight

1. Inspect current frontend structure and route system.
2. Run existing frontend checks.
3. Record current routes and screenshots before changing behavior.
4. If checks fail before changes, stop and report.

---

# Batch 1A｜IA, Navigation, Routes

## 1. Eleven centers

Replace the current 8-center/operations structure with exactly these centers:

```text
1. 工作台
2. 商品中心
3. 商品中心
4. 销售运营中心
5. 客户与业务来源中心
6. 库存与履约中心
7. 成本与利润中心
8. 业绩与提成中心
9. 月结与校正中心
10. 数据开放与集成中心
11. 系统管理中心
```

Remove visible business navigation groups named:

```text
经营管理
operations
channel
platform-admin
account-admin
```

Do not delete business pages. Move their route ownership according to `01-revised-information-architecture.md`.

## 2. Target route mapping

Implement at least these active targets and redirects:

```text
/                         -> replace /workbench
/dashboard                -> replace /workbench
/workbench
/workbench/alerts

/products
/products/:id

/sales-units
/sales-units/:id
/sales-units/external-codes
/sales-units/listings
/sales-units/code-anomalies

/sales/import
/sales/import-batches
/sales/import-batches/:batchId
/sales/orders
/sales/order-items
/sales/refunds
/sales/quotes
/sales/commission-rules

/sources/attribution
/sources/business-source

/inventory
/inventory/inbound
/inventory/outbound
/inventory/shipments
/inventory/express-costs
/inventory/warehouses
TBD batch cost route

/profit
/profit/influencers
/profit/expenses
/profit/cost-snapshots

/performance
/performance/attribution
/performance/commission-plans
/performance/settlements

/month-close
/month-close/:batchId

/integration/api-keys
/integration/import-templates
/integration/connectors
/integration/export-logs

/system/users
/system/roles
/system/permissions
/system/audit-logs
/system/metrics-dictionary
/system/business-rules
/system/backups

/dev/design-system
```

Legacy routes must use client-side replace redirect:

```text
/channel-quotes                 -> /sales/quotes
/sales-import                   -> /sales/import-batches or /sales/import
/profit-dashboard               -> /profit
/data-integration/api-keys      -> /integration/api-keys
/account/users                  -> /system/users
/account/permissions            -> /system/permissions
/settings/platform-brands       -> the correct target, not a dead page
```

Where a later-batch page is not implemented, create a minimal Chinese route placeholder using existing Design System state components. It must clearly state the target module and planned batch, but must not appear under a operations group.

## 3. Route guards

Implement:

- unknown route → `NotFoundState`
- known route without module-view permission → `NoPermissionState`
- missing object ID → object-specific not-found state

Do not fall back to Dashboard.

## 4. Role-aware center visibility

Apply center/page visibility from UX v2.

Critical rule:

- 客户与业务来源中心 is visible only to sales, marketing manager, sales assistant, retail director / authorized executive roles.
- Module-level no-view permission hides the center/page.
- Field-level sensitive permission is handled later by masking, not by hiding the whole module.

## 5. Global shell

Update AppShell / Sidebar / Topbar:

- active center and active page are visually clear
- Topbar always shows month-close status
- Topbar shows warning entry with badge
- environment / user / role state remains visible
- `/dev/design-system` stays outside business navigation
- all user-facing copy is Simplified Chinese

---

# Batch 1B｜Shared Interaction Infrastructure

## 1. URL state foundation

Create reusable typed helpers/hooks for:

- query parsing/serialization
- tabs
- filters
- sorting
- page/size
- saved view ID
- descriptive drawer IDs
- return-to/source context

Do not handwrite URL manipulation separately in each page.

## 2. Tabs URL sync

Update Tabs to support:

```text
?tab=
```

Requirements:

- refresh restores active tab
- browser back/forward works
- page code does not manually call `history.replaceState`
- Product tabs use the exact values in the precedence addendum

## 3. Deep-link drawers

Create a shared pattern for:

```text
quoteId
batchId
userId
transactionId
packageId
dimId
```

Requirements:

- opening drawer pushes URL state
- browser back closes drawer
- closing drawer preserves filters/sort/page
- direct deep link opens list + drawer
- max stack depth 2
- focus returns to trigger row/action

## 4. FilterBar v2

Implement:

- primary filters
- advanced filters popover
- active chips
- reset
- system preset views
- personal saved views
- view selection
- “另存为视图”
- URL synchronization

Saved views may use localStorage in this batch, but must use a typed repository/service interface so backend persistence can replace it later.

## 5. DataTable v2

Implement actual UI and behavior for:

- column visibility
- column order
- density: comfortable / standard / compact
- frozen left identifier column
- frozen right action column
- pagination
- sortable columns
- row selection
- sensitive-column masking hooks
- row status indicator
- settings persistence by user + page
- export action integration point

Do not implement virtualization unless it is already low-risk. Pagination is mandatory.

## 6. List-state restoration

When user:

- opens/closes a drawer
- goes to object detail and returns
- drills into another center and returns

restore:

```text
filters
sort
page
page size
saved view
scroll position
```

Use URL plus a small route-state helper. Do not use `scrollIntoView`.

## 7. High-risk ConfirmDialog template

Create reusable templates for:

- archive / disable / void
- month close lock
- month close reopen
- sensitive export
- permission save
- API key disable

Typed confirmation must support dynamic Simplified Chinese text, e.g.:

```text
锁定 2026-06
```

Do not use `LOCK`.

## 8. Export job/log foundation

Implement a frontend foundation only:

- export scope popover
- optional sensitive-export confirmation
- create backend seed export job
- export job states
- export log repository/service interface
- `/integration/export-logs` can show the backend seed log foundation

Do not connect real file export in this batch unless current code already supports it cleanly.

---

# Tests

Add or update tests for:

1. exactly 11 centers
2. role-based center visibility
3. no `经营管理`
4. legacy route replace redirects
5. unknown route → NotFoundState
6. no permission → NoPermissionState
7. Topbar month-close status always visible
8. Tabs `?tab=` synchronization
9. drawer deep link + browser back
10. filter URL serialization
11. saved view create/apply/delete
12. DataTable density/column settings persistence
13. typed ConfirmDialog validation in Chinese
14. export job/log foundation

Run:

```bash
cd frontend
npm run typecheck
npm run test
npm run build
npm run lint
```

Fix all errors introduced by this goal.

---

# Screenshot acceptance package

Capture at 1440×1000, Simplified Chinese:

```text
docs/ux-v2/implementation-screenshots/batch-1a-1b/
01-sidebar-11-centers-admin.png
02-sidebar-role-filtered.png
03-topbar-month-close-alerts.png
04-not-found.png
05-no-permission.png
06-filter-primary-advanced-chips.png
07-saved-views.png
08-table-column-density-settings.png
09-drawer-deeplink-open.png
10-confirm-typed-chinese.png
11-export-job-log.png
```

Create:

```text
docs/ux-v2/implementation-screenshots/batch-1a-1b/index.md
```

Record route, role, state, and acceptance item for each screenshot.

---

# Hard boundaries

Do not:

- implement the new Workbench content
- implement the five-step import wizard
- implement the month-close workbench
- redesign Product or Sales Unit business pages
- implement channel quote lifecycle
- change profit calculations
- modify backend business models
- modify `docs/design/*`
- change Design Token values
- physically delete business objects
- expose quotation/OA/Webhook/customer/contact P1 features
- execute Batch 2–6

---

# Final report

Provide:

## Summary
## Batch 1A completed items
## Batch 1B completed items
## Files changed
## Routes and redirects
## Tests/checks
## Screenshot package
## Known gaps
## Explicit confirmation that Batch 2–6 were not implemented
## Next recommended goal: Batch 2 only
