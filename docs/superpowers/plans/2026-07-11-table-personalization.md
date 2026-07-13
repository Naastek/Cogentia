# Table Personalization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist per-account and platform-wide table column order plus multi-sort rules, and add authoritative oldest-first creation times to product, goods, and shop lists.

**Architecture:** The backend owns validation, authorization, precedence, and durable records in a new additive table. The shared React table normalizes column order and delegates persistence to a focused preference service/controller while keeping ordinary tables usable during network failures. Existing relational `created_at` values are projected into list DTOs and rendered consistently.

**Tech Stack:** React 19, TypeScript, Vitest, Express 4, legacy SQLite API, SQLite, Vite.

## Global Constraints

- Only `roleId === 'system_admin'` may write system defaults.
- Personal settings override system defaults; updating a system default never overwrites personal records.
- `本表排序个性化保存` stores column order and the complete multi-column sort rules only.
- `恢复系统默认` deletes the personal record and reapplies system or code defaults.
- `操作` is immovable and rightmost.
- Product, goods, and shop lists default to `createdAt ASC`; display `YYYY-MM-DD HH:mm` in Asia/Shanghai.
- No destructive migration and no invented historical creation time.
- Do not include or modify the original checkout's eight local commits or uncommitted files.
- Every behavior change follows red-green-refactor and adds a minimum regression test.

---

### Task 1: Backend preference persistence and creation-time projection

**Files:**
- Modify: `backend/src/db/migrate.ts`
- Modify: `backend/src/db/types.ts`
- Modify: `backend/src/db/repositories/sqliteRepositories.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/tests/api.test.ts`
- Test: `backend/tests/db.test.ts`

**Interfaces:**
- Produces `TablePreferenceValue = { columnOrder: string[]; sorts: Array<{ field: string; direction: 'asc' | 'desc' }> }`.
- Produces repository methods to resolve, save personal/system, and delete personal preferences by authenticated user and `tableKey`.
- Produces authenticated `/api/table-preferences/:tableKey` GET/PUT/DELETE and `/api/table-preferences/:tableKey/system` PUT endpoints.
- Produces `createdAt` on product, sales-unit, optional-sales-unit, and platform-shop list records.

- [ ] Write API and repository tests that expect personal-over-system resolution, account isolation, system-admin-only writes, read-only impersonation rejection, restore-by-delete, invalid key/sort rejection, and projected `createdAt`.
- [ ] Run the focused backend tests and verify they fail because the table/endpoints/projections do not exist.
- [ ] Add only `CREATE TABLE IF NOT EXISTS table_preferences (...)` plus indexes; do not update or delete business rows.
- [ ] Implement repository JSON parsing/validation and UPSERTs with parameterized SQL. Return a resolved payload with source `personal | system | code` and do not expose another user's record.
- [ ] Add routes behind authentication. Enforce `system_admin` and reject simulated read-only writes with 403.
- [ ] Project relational creation times as canonical UTC ISO strings using SQL `created_at` rather than trusting `data_json`.
- [ ] Re-run focused tests until green, then run backend typecheck and lint.
- [ ] Commit only Task 1 files with message `feat: persist table preferences`.

### Task 2: Shared DataTable column reordering contract

**Files:**
- Modify: `frontend/src/design-system/components/DataTable/types.ts`
- Modify: `frontend/src/design-system/components/DataTable/Component.tsx`
- Modify: `frontend/src/design-system/components/DataTable/DataTable.css`
- Test: `frontend/src/design-system/components/DataTable/DataTable.test.tsx`
- Test: `frontend/src/design-system/__tests__/foundation.test.tsx`

**Interfaces:**
- Produces controlled/non-controlled `columnOrder`, `defaultColumnOrder`, and `onColumnOrderChange` props.
- Produces a normalization helper that filters missing keys, appends new keys in code order, and always places `action` last.
- Consumes existing controlled `sorts`/`onSortsChange` without changing sort semantics.

- [ ] Write failing tests for a dedicated header drag handle, header/body/colgroup synchronized order, immovable `action`, order normalization, new-column append, and export order.
- [ ] Run the focused DataTable tests and confirm missing drag controls/order behavior cause the failures.
- [ ] Implement normalized ordered columns and use them for every table rendering/sizing/export/sticky path.
- [ ] Implement accessible pointer/HTML drag behavior on the grip only; preserve click-to-sort on the title and keyboard-operable sorting.
- [ ] Add compact drag-handle styles and dragging affordance without changing unrelated table chrome.
- [ ] Re-run focused tests until green, then run frontend typecheck and lint.
- [ ] Commit only Task 2 files with message `feat: reorder data table columns`.

### Task 3: Account-backed preference controls for every shared table

**Files:**
- Create: `frontend/src/api/services/tablePreferences.ts`
- Create: `frontend/src/design-system/components/DataTable/useTablePreferences.ts`
- Modify: `frontend/src/design-system/components/DataTable/types.ts`
- Modify: `frontend/src/design-system/components/DataTable/Component.tsx`
- Test: `frontend/src/api/__tests__/services.test.ts`
- Test: `frontend/src/design-system/components/DataTable/DataTable.test.tsx`

**Interfaces:**
- Consumes Task 1 endpoints and Task 2 column-order props.
- Derives a stable default table key from route plus row key plus code column keys, with an optional explicit `preferenceKey` escape hatch.
- Exposes exact labels `本表排序个性化保存`, `恢复系统默认`, and platform-admin-only `设为系统默认`.

- [ ] Write failing service and component tests for load precedence, personal save of order+all sorts, restore, system save visibility, failure toast, and preserving code defaults when no record exists.
- [ ] Run focused tests and verify the missing service/controls fail.
- [ ] Implement typed API calls and a hook that snapshots code defaults, loads resolved preferences, normalizes them, and coordinates save/delete actions.
- [ ] Integrate controls into the shared table toolbar. Use `getRuntimeUser()` only for display gating; rely on backend authorization for security.
- [ ] Ensure simulated/read-only users cannot trigger writes and that fetch failure never blocks table rows.
- [ ] Re-run focused tests until green, then run frontend typecheck and lint.
- [ ] Commit Task 3 files with message `feat: save table personalization`.

### Task 4: Product, goods, and shop creation-time defaults

**Files:**
- Modify: `frontend/src/api/services/products.ts`
- Modify: `frontend/src/api/services/platformShops.ts`
- Modify: `frontend/src/features/product/ProductDetailPage.tsx`
- Modify: `frontend/src/features/core/CorePages.tsx`
- Test: `frontend/src/features/product/ProductDetailPage.test.tsx`
- Test: `frontend/src/__tests__/app-routing.test.tsx`

**Interfaces:**
- Consumes Task 1 `createdAt` and Task 3 preference controls.
- Uses code defaults `{ field: 'createdAt', direction: 'asc' }` for `/products`, `/sales-units`, and `/sales/shops`.

- [ ] Write failing page tests asserting `添加时间` occurs before `操作`, rows initially sort oldest-first, and UTC timestamps render as exact China-time `YYYY-MM-DD HH:mm` strings.
- [ ] Run focused page tests and confirm they fail for missing columns/defaults.
- [ ] Preserve `createdAt` through product/profile and sales-unit/shop row mappings.
- [ ] Add sortable datetime columns before action and set the three code-default sort states to `createdAt ASC`.
- [ ] Re-run focused tests until green, then run frontend typecheck and lint.
- [ ] Commit Task 4 files with message `feat: show list creation times`.

### Task 5: Cross-task review, full validation, and isolated release

**Files:**
- Review all files changed since `origin/main`.

**Interfaces:**
- Consumes Tasks 1-4 and produces the exact commit range deployed to the remote deployment branch.

- [ ] Generate a review package from the fixed merge base to HEAD and dispatch a fresh reviewer for correctness, security, data safety, accessibility, and spec compliance.
- [ ] Fix every Critical/Important finding test-first and re-review.
- [ ] Run `git diff --check`.
- [ ] Run backend `npm run typecheck && npm test && npm run build && npm run lint && npm audit`.
- [ ] Run frontend `npm run typecheck && npm test && npm run build && npm run lint && npm audit`.
- [ ] Run Compose config with a command-scoped strong placeholder secret if the local environment lacks one.
- [ ] Verify the branch contains only commits descended from the fetched `origin/main` base and none of the original checkout's pending work.
- [ ] Push the isolated branch commit range to `origin/main`, then push `main:codex/ui-system-p1-6-complete` without rewriting the other Session's local branches.
- [ ] On the server, run the online SQLite backup before deploying the additive preference table, fast-forward `/opt/cogentia/current`, run environment validation and `staging-up.sh`.
- [ ] Verify server SHA, local and public health, authenticated table behavior, and live bundle strings.
