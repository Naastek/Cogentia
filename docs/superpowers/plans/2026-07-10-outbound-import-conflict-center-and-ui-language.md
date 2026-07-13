# Outbound Import Conflict Center and UI Language Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a refresh-safe batch conflict center for outbound imports, let users explicitly resolve unique optional-sales-unit conflicts in place, and replace implementation-oriented import copy with user task language across the repository.

**Architecture:** Persist lossless workbook source rows for new outbound-import batches, expose allowlisted batch-read and recheck endpoints, and keep final confirmation as the only inventory write. Add a static conflict sub-route that reuses the outbound-import page key, resolves SKU/shop master-data conflicts through existing permission-protected endpoints, and returns to the import confirmation flow after a server recheck. Audit all user-visible business copy semantically while preserving internal `preview` protocol names and genuine visual/forecast previews.

**Tech Stack:** Node.js 24, TypeScript, Express 4, legacy SQLite API, Vitest, Supertest, React 19, Vite, Testing Library, existing Cogentia design-system components.

## Global Constraints

- `开始导入` and `重新检查` never write `warehouse_outbound_lines`; only `确认导入` writes formal outbound records.
- New batches persist lossless JSON-compatible source rows; existing batches are never rewritten and return 409 when safe recheck is impossible.
- Recheck is allowed only for `previewed` batches and atomically rejects `confirmed` batches without changing data.
- Batch-read responses use an explicit allowlist and never return `sourceRows`, full stored rows, `data_json`, arbitrary workbook columns, or internal signatures.
- The conflict route reuses visibility page key `inventory.outbound-import`; action buttons and endpoints retain their existing action-specific permissions.
- Historical audit rows are not rewritten; legacy actions are translated only at response/display time and remain mapped to the correct page.
- Internal functions, API paths, types, and database status names may retain `preview`; genuine visual or forecast previews keep accurate preview wording.
- No destructive migration, seed rewrite, database reset, `git reset --hard`, or `git checkout -- <file>`.
- Every behavior change follows red-green-refactor and receives an independent reviewer before release.

---

### Task 1: Lossless outbound batch read and recheck backend

**Files:**
- Modify: `backend/src/workflows/outboundImport.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/tests/outbound-import.test.ts`
- Test: `backend/tests/api.test.ts`

**Interfaces:**
- Produces: `getOutboundImportBatch(db: StagingDatabase, batchId: string): OutboundImportBatchPublic | undefined`.
- Produces: `recheckOutboundImport(db: StagingDatabase, batchId: string, operator: string): OutboundImportBatchPublic | undefined`.
- Produces: `GET /api/outbound-import/batches/:batchId` and `POST /api/outbound-import/batches/:batchId/recheck`.
- Preserves: existing `previewOutboundImport(...)` and `confirmOutboundImport(...)` public behavior and the existing `/preview-file` and `/confirm` routes.

- [ ] **Step 1: Add failing persistence and allowlist tests**

Add backend tests that create a new preview containing invalid quantity/date values and a unique extra workbook property, then inspect the stored batch and GET response:

```ts
expect(JSON.parse(stored.data_json).sourceRows[0]).toMatchObject({
  quantity: 'not-a-number',
  shippedAt: 'not-a-date'
});
expect(batch.body.data).not.toHaveProperty('sourceRows');
expect(batch.body.data).not.toHaveProperty('rows');
expect(JSON.stringify(batch.body.data)).not.toContain('privateWorkbookColumn');
```

Run:

```bash
cd backend && npm test -- tests/outbound-import.test.ts tests/api.test.ts
```

Expected: FAIL because the batch does not persist lossless `sourceRows` and the GET endpoint does not exist.

- [ ] **Step 2: Add failing recheck state-machine tests**

Cover these exact cases:

```ts
expect(rechecked.body.data.validationErrors).toEqual(
  expect.arrayContaining([expect.objectContaining({ code: 'QUANTITY_INVALID', value: 'not-a-number' })])
);
expect(outboundLineCountAfterRecheck).toBe(outboundLineCountBeforeRecheck);
expect(confirmedRecheck.body.error.code).toBe('OUTBOUND_IMPORT_ALREADY_CONFIRMED');
expect(legacyRecheck.body.error.code).toBe('OUTBOUND_IMPORT_SOURCE_FILE_REQUIRED');
```

Also assert the confirmed batch's `status`, `validation_json`, and `data_json` are byte-for-byte unchanged after the rejected recheck.

Run the same focused backend command and verify expected assertion/404 failures.

- [ ] **Step 3: Persist lossless source rows for new batches**

In `previewOutboundImport`, store the pre-validation parsed rows alongside the current summary and matched rows:

```ts
const data = {
  summary: preview,
  rows: matchedRows,
  sourceRows: sourceRows.map((row) => ({ ...row }))
};
```

Do not add a migration or update existing `warehouse_outbound_import_batches` rows.

- [ ] **Step 4: Implement an explicit public batch DTO**

Build the DTO field-by-field rather than spreading stored JSON:

```ts
type OutboundImportBatchPublic = {
  batchId: string;
  status: string;
  sourceFilename: string;
  sourceType?: string;
  sourceLabel?: string;
  settlementMonth?: string;
  templateType: string;
  warehouse: { id: string; name: string; matchedBy: string };
  period: { start: string | null; end: string | null };
  rowCount: number;
  skippedRows: SkippedRows;
  unmatchedSkuCodes: string[];
  unmatchedSkuMappings: Array<{ skuCode: string; productName: string }>;
  unmatchedShops: string[];
  validationErrors: ValidationError[];
  matched: PreviewMatched;
  overwriteImpact: OverwriteImpact;
  confirmable: boolean;
  insertedRows?: number;
  supersededRows?: number;
  outboundDates?: string[];
};
```

`getOutboundImportBatch` selects only the batch row needed, parses `data_json`, and calls this allowlist constructor. It must never expose `sourceRows`, stored `rows`, or raw `data_json`.

- [ ] **Step 5: Implement transactional recheck**

`recheckOutboundImport` must:

1. Load the batch by ID.
2. Return `undefined` for missing batches.
3. Throw 409 `OUTBOUND_IMPORT_ALREADY_CONFIRMED` unless status is exactly `previewed`.
4. Throw 409 `OUTBOUND_IMPORT_SOURCE_FILE_REQUIRED` if `sourceRows` is absent.
5. Re-run `validateAndMatchRows` from `sourceRows`, recompute period and overwrite impact, and update summary/rows/validation.
6. Use `UPDATE ... WHERE id = ? AND status = 'previewed'`; require one changed row.
7. Audit `重新检查仓库出库文件` without storing raw source rows.
8. Return the allowlisted public DTO.

- [ ] **Step 6: Wire permission-protected routes**

Add to `backend/src/app.ts`:

```ts
app.get('/api/outbound-import/batches/:batchId', requirePermission('inventory.manage'), handler);
app.post('/api/outbound-import/batches/:batchId/recheck', requirePermission('inventory.manage'), handler);
```

Map missing batches to 404 and workflow errors through `sendWorkflowError`.

- [ ] **Step 7: Run focused backend tests**

```bash
cd backend && npm test -- tests/outbound-import.test.ts tests/api.test.ts
```

Expected: PASS; no formal outbound row is created by GET or recheck.

- [ ] **Step 8: Commit the backend vertical slice**

```bash
git add backend/src/workflows/outboundImport.ts backend/src/app.ts backend/tests/outbound-import.test.ts backend/tests/api.test.ts
git commit -m "feat: add safe outbound import batch recheck"
```

---

### Task 2: Audit action language without historical data rewrites

**Files:**
- Modify: `backend/src/workflows/outboundImport.ts`
- Modify: `backend/src/auth/pagePermissionMap.ts`
- Modify: `backend/src/db/repositories/sqliteRepositories.ts`
- Test: `backend/tests/audit-logs.test.ts`
- Test: `backend/tests/outbound-import.test.ts`

**Interfaces:**
- Produces: `auditActionDisplayLabel(action: string): string` in `pagePermissionMap.ts` or a colocated audit-label module.
- Consumes: new action `检查仓库出库文件` and legacy action `预览仓库出库导入`.
- Preserves: stored historical `audit_logs.action` values.

- [ ] **Step 1: Write failing action-label tests**

Insert both legacy and new actions and assert API output/page ownership:

```ts
expect(resolveAuditActionPage('预览仓库出库导入')).toBe('inventory.outbound-import');
expect(resolveAuditActionPage('检查仓库出库文件')).toBe('inventory.outbound-import');
expect(apiRows.map((row) => row.action)).toEqual(['检查仓库出库文件', '检查仓库出库文件']);
expect(storedLegacy.action).toBe('预览仓库出库导入');
```

Run:

```bash
cd backend && npm test -- tests/audit-logs.test.ts tests/outbound-import.test.ts
```

Expected: FAIL because the legacy action is still returned verbatim and the new prefix is not mapped.

- [ ] **Step 2: Add dual page mappings and display translation**

Keep both mappings:

```ts
{ prefix: '预览仓库出库导入', pageKey: 'inventory.outbound-import', fallbackLabel: '出库导入' },
{ prefix: '检查仓库出库文件', pageKey: 'inventory.outbound-import', fallbackLabel: '出库导入' }
```

Translate only returned/displayed action text:

```ts
export function auditActionDisplayLabel(action: string) {
  return action === '预览仓库出库导入' ? '检查仓库出库文件' : action;
}
```

Apply it when mapping audit log repository records to API records; do not run SQL updates.

- [ ] **Step 3: Change only future outbound audit creation**

Change the preview audit action to `检查仓库出库文件`; keep confirmation as `确认仓库出库导入` and recheck as `重新检查仓库出库文件`.

- [ ] **Step 4: Run focused audit tests**

```bash
cd backend && npm test -- tests/audit-logs.test.ts tests/outbound-import.test.ts
```

Expected: PASS, including proof that the legacy database row is unchanged.

- [ ] **Step 5: Commit the audit-language slice**

```bash
git add backend/src/workflows/outboundImport.ts backend/src/auth/pagePermissionMap.ts backend/src/db/repositories/sqliteRepositories.ts backend/tests/audit-logs.test.ts backend/tests/outbound-import.test.ts
git commit -m "fix: present outbound audit actions in task language"
```

---

### Task 3: Frontend batch APIs and conflict sub-route

**Files:**
- Modify: `frontend/src/api/services/outbound.ts`
- Modify: `frontend/src/api/__tests__/services.test.ts`
- Modify: `frontend/src/app/routes.ts`
- Modify: `frontend/src/app/modules.test.tsx`
- Modify: `frontend/src/App.tsx`
- Create: `frontend/src/features/inventory/OutboundImportConflictPage.tsx`
- Test: `frontend/src/__tests__/app-routing.test.tsx`

**Interfaces:**
- Produces: `getOutboundImportBatch(batchId: string)`.
- Produces: `recheckOutboundImport(batchId: string)`.
- Produces route ID `outbound-import-conflicts` at `/inventory/outbound/import/conflicts` with `visibilityPageKey: 'inventory.outbound-import'`.
- Produces App rendering hook and a minimal `OutboundImportConflictPage` shell that Task 4 completes.

- [ ] **Step 1: Write failing service and route tests**

Assert exact calls:

```ts
await getOutboundImportBatch('OBI-123');
expect(fetchMock).toHaveBeenCalledWith(expect.stringEndingWith('/outbound-import/batches/OBI-123'), expect.anything());

await recheckOutboundImport('OBI-123');
expect(lastRequest.method).toBe('POST');
```

Assert the route is released, permissioned by `inventory.manage`, reuses `inventory.outbound-import`, and is not added to sidebar page lists.

Run:

```bash
cd frontend && npm test -- src/api/__tests__/services.test.ts src/app/modules.test.tsx src/__tests__/app-routing.test.tsx
```

Expected: FAIL for missing functions/route/page rendering.

- [ ] **Step 2: Add typed service functions**

```ts
export function getOutboundImportBatch(batchId: string): Promise<ApiResponse<OutboundImportPreview>> {
  return apiGet(`/outbound-import/batches/${encodeURIComponent(batchId)}`);
}

export function recheckOutboundImport(batchId: string): Promise<ApiResponse<OutboundImportPreview>> {
  return apiPost(`/outbound-import/batches/${encodeURIComponent(batchId)}/recheck`, {});
}
```

- [ ] **Step 3: Add the static conflict route**

Add a non-sidebar child route definition using `visibilityPageKey: 'inventory.outbound-import'`, `permission: 'inventory.manage'`, and `releaseStatus: 'released'`. Create a minimal `OutboundImportConflictPage` that renders the `处理导入冲突` page heading, and render it from `App.tsx` when the route ID matches. Task 4 replaces the shell with the tested batch workflow.

- [ ] **Step 4: Run focused frontend routing/service tests**

Use the command from Step 1. Expected: PASS.

- [ ] **Step 5: Commit the frontend contract slice**

```bash
git add frontend/src/api/services/outbound.ts frontend/src/api/__tests__/services.test.ts frontend/src/app/routes.ts frontend/src/app/modules.test.tsx frontend/src/App.tsx frontend/src/features/inventory/OutboundImportConflictPage.tsx frontend/src/__tests__/app-routing.test.tsx
git commit -m "feat: add outbound conflict route contracts"
```

---

### Task 4: Table-based outbound import conflict center

**Files:**
- Modify: `frontend/src/features/inventory/OutboundImportConflictPage.tsx`
- Create: `frontend/src/features/inventory/OutboundImportConflictPage.test.tsx`
- Modify: `frontend/src/features/inventory/OutboundPages.css`
- Modify: `frontend/src/features/inventory/OutboundImportPage.tsx`
- Modify: `frontend/src/features/inventory/OutboundImportPage.test.tsx`

**Interfaces:**
- Consumes: `getOutboundImportBatch`, `recheckOutboundImport`, warehouse-code preview/confirm APIs, and platform-shop list/match/create APIs.
- Produces: a refresh-safe page driven by the `batchId` query parameter.
- Produces: navigation back to `/inventory/outbound/import?batchId=<id>` when recheck becomes confirmable.
- Preserves: final `confirmOutboundImport(batchId)` as the only formal outbound write.

- [ ] **Step 1: Write the failing conflict-page load and filtering tests**

Render with `?batchId=OBI-123` and mock a batch containing SKU, shop, and field conflicts. Assert:

```ts
expect(await screen.findByRole('heading', { name: '处理导入冲突' })).toBeInTheDocument();
expect(screen.getByText('3 项待处理')).toBeInTheDocument();
fireEvent.click(screen.getByRole('button', { name: '货品编号' }));
expect(screen.getByText('HSJMD')).toBeInTheDocument();
expect(screen.queryByText('润佳旗舰店')).not.toBeInTheDocument();
```

Also cover missing batch ID, 404, confirmed read-only state, and permission-hidden actions.

Run:

```bash
cd frontend && npm test -- src/features/inventory/OutboundImportConflictPage.test.tsx
```

Expected: FAIL because the page does not exist.

- [ ] **Step 2: Implement the page shell and conflict model**

Build rows from `unmatchedSkuMappings`, `unmatchedShops`, and `validationErrors` with stable keys and a `kind: 'sku' | 'shop' | 'field'`. Use existing `PageHeader`, `KpiCard`, `SegmentedControl`, `DataTable`, `StatusBadge`, dialogs, Toasts, and permission hooks. Load only through the batch GET API.

- [ ] **Step 3: Write the failing unique optional-sales-unit resolution test**

Mock warehouse-code preview with:

```ts
{
  action: 'create',
  errors: [],
  next: {
    salesUnitId: 'SU-CA8D7AB7',
    productName: '花生酱抹刀',
    shippingCode: 'HSJMD',
    warehouseId: 'WH-AH-CZ'
  }
}
```

Assert the row shows `发现同名待完善销售单元`, confirmation text includes `SU-CA8D7AB7`, no confirm API runs before user confirmation, and confirmation calls the signed warehouse-code confirm endpoint.

- [ ] **Step 4: Implement SKU row actions**

- Unique formal or optional target: show `绑定现有商品` and require explicit confirmation.
- No target with `createSalesUnit: true`: show `新建待完善商品`, require name confirmation, then call the existing signed confirm flow.
- Ambiguous/inactive: show a blocking explanation and `前往商品维护`; never guess.
- After a successful master-data write, mark only that row `待重新检查`.

- [ ] **Step 5: Write and implement shop-resolution tests**

Cover selecting an existing shop alias, creating a distributor when permitted, cancelling, API failure, and missing action permission. Reuse the existing shop endpoints; do not add a frontend-only resolved state that enables final confirmation.

- [ ] **Step 6: Write and implement recheck/navigation tests**

Assert `重新检查` remains available for every eligible previewed batch, including stale conflicts resolved elsewhere. If the response is still blocked, refresh table counts in place; if `confirmable: true`, navigate to `/inventory/outbound/import?batchId=...`.

Field conflicts display row/field/value/message and `替换文件`; they do not render editable quantity/date/order inputs.

- [ ] **Step 7: Update the import page to restore a batch by query parameter**

On `/inventory/outbound/import?batchId=...`, load the allowlisted batch and open the confirmation drawer. If the batch is blocked, navigate to the conflict route. Remove the old inline conflict resolver from the confirmation drawer after conflict-page coverage is green; retain the matched-mappings viewer.

- [ ] **Step 8: Run focused conflict/import tests**

```bash
cd frontend && npm test -- src/features/inventory/OutboundImportConflictPage.test.tsx src/features/inventory/OutboundImportPage.test.tsx
```

Expected: PASS with no React act warnings or console errors.

- [ ] **Step 9: Commit the conflict-center vertical slice**

```bash
git add frontend/src/features/inventory/OutboundImportConflictPage.tsx frontend/src/features/inventory/OutboundImportConflictPage.test.tsx frontend/src/features/inventory/OutboundPages.css frontend/src/features/inventory/OutboundImportPage.tsx frontend/src/features/inventory/OutboundImportPage.test.tsx
git commit -m "feat: add batch outbound import conflict center"
```

---

### Task 5: Repository-wide user-interface language audit

**Files:**
- Modify: `frontend/src/features/inventory/OutboundImportPage.tsx`
- Modify: `frontend/src/features/inventory/OutboundImportConflictPage.tsx`
- Modify: `frontend/src/features/core/CorePages.tsx`
- Modify: `frontend/src/features/product/ProductDetailPage.tsx`
- Modify: `frontend/src/features/profit/ProfitDashboardPage.tsx`
- Modify: `frontend/src/features/sales-ops/DataImportSettingsPage.tsx`
- Modify: relevant frontend test files beside the files above
- Modify: `backend/src/db/repositories/sqliteRepositories.ts`
- Modify: `backend/src/workflows/trialWorkflows.ts`
- Modify: relevant backend tests that assert returned business messages
- Create: `frontend/src/__tests__/business-language.test.ts`

**Interfaces:**
- Produces: user task language for import actions/status/errors while retaining internal protocol names.
- Preserves: `设计系统预览`, genuine `毛利预览`, internal API/type/function/database identifiers.

- [ ] **Step 1: Add a failing business-language guard test**

Scan business source files (excluding tests and `design-system/preview`) and reject implementation-oriented phrases:

```ts
const forbidden = [
  '生成预览',
  '重新预览',
  '后端预览',
  '等待出库预览',
  '预览通过',
  '请先生成可确认预览'
];
```

The test must target user-visible string literals only; do not fail internal identifiers containing `preview`.

Run:

```bash
cd frontend && npm test -- src/__tests__/business-language.test.ts
```

Expected: FAIL and list the current user-facing offenders.

- [ ] **Step 2: Update the outbound import journey copy**

Use these exact terms:

- `生成预览` → `开始导入`
- `预览中` → `正在检查文件`
- `等待出库预览` → `等待开始导入`
- `预览通过` → `检查通过`
- `预览存在未匹配` → `发现待处理问题`
- `重新预览` → `重新检查`
- `预览摘要` → `导入检查结果`
- `最近预览` → `最近导入任务`
- `请先生成可确认预览` → `请先开始导入并完成检查`

Loading messages must state that checking does not write formal records; the final action remains `确认导入`.

- [ ] **Step 3: Semantically audit other business imports and placeholder copy**

- Warehouse-code and inventory imports use `开始导入`, `正在检查导入内容`, `检查结果`, and `确认导入`.
- Product import success says `文件检查完成，请确认后导入产品资料`.
- Profit `预览口径` becomes `试算口径`.
- `预览只读` becomes `只读说明` or `尚未开放编辑` according to context.
- API-key masked display becomes `密钥标识` or `掩码值`.
- Preserve `毛利预览` and developer-only design-system preview wording.

- [ ] **Step 4: Update backend user-visible errors without renaming protocol identifiers**

Examples:

- `预览签名已失效，请重新生成预览。` → `导入数据已变化，请重新检查。`
- `销售导入文件没有可预览的数据行。` → `销售导入文件没有可导入的数据行。`
- Future audit actions use task language while historical rows remain untouched.

- [ ] **Step 5: Update affected assertions and run focused language tests**

```bash
cd frontend && npm test -- src/__tests__/business-language.test.ts src/features/inventory/OutboundImportPage.test.tsx src/features/inventory/OutboundImportConflictPage.test.tsx src/__tests__/app-routing.test.tsx
cd backend && npm test -- tests/outbound-import.test.ts tests/audit-logs.test.ts tests/api.test.ts
```

Expected: PASS; a final `rg` leaves only genuine preview wording or internal identifiers.

- [ ] **Step 6: Commit the language audit**

```bash
git add frontend backend
git commit -m "fix: use task language across business interfaces"
```

---

### Task 6: Full verification, independent review, and release

**Files:**
- Modify only files required by verified review findings.
- Do not alter server `.env`, Docker volume data, or unrelated projects.

**Interfaces:**
- Consumes all completed tasks.
- Produces a reviewed, fully validated, pushed, deployed, and live-verified release.

- [ ] **Step 1: Run focused red-green suites one final time**

```bash
cd backend && npm test -- tests/outbound-import.test.ts tests/audit-logs.test.ts tests/api.test.ts
cd frontend && npm test -- src/features/inventory/OutboundImportConflictPage.test.tsx src/features/inventory/OutboundImportPage.test.tsx src/__tests__/business-language.test.ts src/__tests__/app-routing.test.tsx
```

- [ ] **Step 2: Run repository-required full validation**

```bash
cd backend && npm run typecheck && npm test && npm run build && npm run lint && npm audit
cd frontend && npm run typecheck && npm test && npm run build && npm run lint && npm audit
AUTH_SECRET=0123456789abcdef0123456789abcdef NODE_ENV=production docker compose -f docker-compose.staging.yml config --quiet
git diff --check
```

Expected: all commands exit 0 and both audits report 0 vulnerabilities.

- [ ] **Step 3: Perform browser-level UX verification**

Run the app against an isolated test database, then verify desktop and narrow layouts for:

1. `开始导入` disabled/enabled states.
2. Conflict navigation and batch refresh recovery.
3. A table filters and row actions.
4. Unique optional-sales-unit confirmation.
5. Recheck staying blocked vs navigating to confirmation.
6. Final confirmation as the only formal write.

Capture screenshots and inspect console/network errors; do not use production data for destructive test imports.

- [ ] **Step 4: Dispatch an independent reviewer**

Review all commits since `fc9a9ed` for correctness, data safety, permission suppression, response leakage, React behavior, and user-language consistency. Fix Critical/High/Medium findings, rerun affected focused tests, and obtain a clean re-review.

- [ ] **Step 5: Confirm complete project scope and commit any final fixes**

```bash
git status --short
git add -A
git diff --cached --check
git commit -m "fix: complete outbound import conflict workflow"
```

Skip the final commit only if the worktree is already clean. The user explicitly authorized committing all project contents; still inspect the staged diff and do not include `.env`, database files, backups, or ignored visual-companion artifacts.

- [ ] **Step 6: Push authoritative branches**

```bash
git push origin main
git push origin main:codex/ui-system-p1-6-complete
git ls-remote origin refs/heads/main refs/heads/codex/ui-system-p1-6-complete
```

Both remote refs must resolve to the local `HEAD` commit.

- [ ] **Step 7: Deploy through the established server checkout**

Use the repository-configured SSH key and the external server runbook. On the server:

```bash
cd /opt/cogentia/current
git fetch origin codex/ui-system-p1-6-complete
git merge --ff-only FETCH_HEAD
bash scripts/require-staging-env.sh
bash scripts/staging-up.sh
```

Do not overwrite `.env` or restore/replace the SQLite volume.

- [ ] **Step 8: Verify live release**

```bash
curl -k https://111.231.23.215/cogentia/health
curl -k -o /dev/null -w '%{http_code}\n' https://111.231.23.215/cogentia/
```

Also verify the served JavaScript contains `开始导入`, `处理导入冲突`, `绑定现有商品`, and `重新检查`; verify protected batch APIs return 401 when unauthenticated; verify the server checkout and both remote refs equal local `HEAD`.

---

## Execution Selection

The user explicitly requested direct implementation through commit and server deployment. Use **Subagent-Driven Development** for the independent backend, frontend, and language-audit slices, with the top-level orchestrator integrating contracts and performing the final release review.
