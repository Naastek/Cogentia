# 10｜UX Architecture v2 Implementation Precedence Addendum

> Version: v2.1.1  
> Status: Frozen for Codex implementation  
> Purpose: resolve residual wording conflicts inside `docs/ux-v2/00–09`.

## 1. Source precedence

When implementation documents conflict, use this order:

1. `retail_ops_prd_v1.0_for_design.md`
2. `docs/ux-v2/09-decision-log.md`
3. This addendum
4. `docs/ux-v2/01–08`
5. `docs/design/*`
6. Current code behavior

Do not preserve current behavior when it conflicts with the sources above.

## 2. Mandatory corrections

### 2.1 Quote drawer query

Use:

```text
/sales/quotes?quoteId=Q-2026-0481
```

Do not use `?quote=` or generic `?obj=`.

### 2.2 Product tabs

Use:

```text
/products/:id?tab=overview
/products/:id?tab=cost
/products/:id?tab=price
/products/:id?tab=sales-units
/products/:id?tab=inventory
/products/:id?tab=profit
/products/:id?tab=audit
```

Do not create `/products/:id/cost` style routes.

### 2.3 Month-close typed confirmation

Use Simplified Chinese:

```text
锁定 YYYY-MM
```

Example:

```text
锁定 2026-06
```

Any remaining `LOCK` wording in `06/07/08` is obsolete.

### 2.4 Permission behavior

Use the three-level rule from `09-decision-log.md`:

1. No module-view permission → hide center, navigation item, page entry, or relevant tab.
2. Has module permission but lacks sensitive-field permission → keep structure and mask sensitive values.
3. Has view permission but lacks edit permission → show readonly content and hide/disable write actions.

Any statement saying all tabs must always remain visible is obsolete.

### 2.5 Production batch actual cost

The only write entry is:

```text
/inventory/production-batches
```

Owner: supply chain.

Product detail and profit center show readonly references only.

### 2.6 Import batch drill-down

Use:

```text
/sales/import-batches
→ ?batchId=ID preview drawer
→ /sales/import-batches/:batchId full detail
```

After posting, navigate to the full batch detail page.

### 2.7 Old routes

Use client-side `replace` redirects. Do not claim HTTP 301 unless server config is separately changed.

### 2.8 User-facing language

All user-facing UI copy must be Simplified Chinese. Code identifiers and route paths remain English.

## 3. Batch 1A/1B scope boundary

Batch 1A and 1B may modify:

- app routes
- navigation model
- AppShell / Sidebar / Topbar
- shared URL-state helpers
- shared drawer state helpers
- Tabs
- FilterBar
- DataTable
- ConfirmDialog
- export job/log foundation
- tests and backend seed records required for these foundations

They must not redesign or fully implement:

- workbench business content
- import wizard workflow
- month-close workflow
- Product business tabs
- Sales Unit detail
- channel quote lifecycle
- profit calculation
- performance/commission
- inventory business flows
- backend data models

Those belong to later batches.
