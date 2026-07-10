# Table Personalization Design

## Goal

Give every shared `DataTable` a consistent way to reorder business columns and persist the current row-sort rules, while allowing only the platform administrator to publish a system default. Add the real database creation time to the product, goods, and shop lists and make those three lists default to oldest-first.

## Confirmed behavior

- Reorderable business columns expose a dedicated drag handle in the header. Clicking the title remains row sorting.
- The `action` column is never draggable and remains the rightmost column.
- `本表排序个性化保存` stores the current column order plus the complete multi-column sort priority and directions for the signed-in account.
- `恢复系统默认` removes that personal record and immediately applies the system default; if none exists, it applies the code default.
- Only `roleId === 'system_admin'` sees and may use `设为系统默认`.
- A system default stores the current column order and sort rules. It never overwrites existing personal settings.
- Preferences are server-backed and scoped by stable table key. Personal settings follow the account across devices.
- Filters, frozen columns, density, and column visibility are not persisted in this change.
- Product list, goods list, and shop management add an `添加时间` column immediately before `操作`. It renders in Asia/Shanghai as `YYYY-MM-DD HH:mm` without seconds.
- Those three lists use `createdAt ASC` as their code default. Their existing database `created_at` values are authoritative; no historical timestamps are invented and no destructive migration is needed.
- Other tables gain the shared personalization capability but do not receive an `添加时间` column or a changed business default sort.

## Architecture

### Persistence and authorization

Add an append-only `table_preferences` table with a composite identity for `scope`, `user_id`, and `table_key`. Personal records use scope `personal` and the authenticated user id. System records use scope `system` and a reserved empty user id. The stored JSON contains only validated column keys and sort entries.

Authenticated users may read the resolved preference for a table, save their own preference, and delete their own preference. The backend, not the frontend, enforces that only `system_admin` may write system defaults. Impersonated read-only sessions cannot write preferences because they represent a simulated account.

### Shared table behavior

`DataTable` owns transient column-order state and supports controlled sort state as it does today. A stable preference key enables server synchronization. Unknown or removed keys are discarded; newly introduced columns are appended in code order before the non-draggable action column. Header, body, colgroup, export, sizing, and sticky calculations all consume the same normalized ordered-column array.

The preference toolbar loads the resolved preference, applies it without flashing an invalid order, and exposes the three confirmed actions. Network failures leave the table usable with its current in-memory/code defaults and surface a toast instead of blocking the page.

### Creation-time projection

The product, sales-unit, optional-sales-unit, and platform-shop list queries project the relational `created_at` column into `data_json.createdAt` as an ISO UTC value. Page row mapping preserves the value. A shared datetime renderer formats it in the required China timezone format.

## Validation

- Backend API tests cover personal isolation, system-admin enforcement, precedence, delete/restore, payload validation, and creation-time projection.
- Design-system tests cover drag handles, action-column locking, normalized saved order, full multi-sort persistence callbacks, and dynamic column additions.
- Routing/page tests cover the three `添加时间` columns, `createdAt ASC` defaults, and exact `YYYY-MM-DD HH:mm` rendering.
- Full backend and frontend typecheck, test, build, lint, and audit plus Compose config are required before release.
- A fresh reviewer must approve the branch. Deployment must push only this isolated branch's commits, fast-forward the deployment branch, then verify server SHA, private/public health, and live assets/behavior.
