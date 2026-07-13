# Sales Data, Dealer Pricing, And Refund Workbench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the complete outbound-driven sales operations flow: self-operated exact reconciliation, dealer SKU pricing, order-level exceptions, net-sales dashboards, SKU-level refunds, locked-month adjustment versions, and production role controls.

**Architecture:** Add an append-only sales-data domain alongside the existing outbound, shop, quote, sales-order, and month-close models. Platform orders and confirmed outbound facts feed a stable staged order aggregate; self-operated shops reconcile exactly against platform order cents, while dealer shops use versioned shop+SKU prices. Posted sales lines retain immutable price/source snapshots, refunds append events against specific sales lines, and locked months receive successor adjustment versions without modifying the original locked snapshot.

**Tech Stack:** Node.js 24, TypeScript 5.8, Express 4, legacy SQLite API, Vitest, Supertest, React 19, Vite 7, Testing Library, existing Cogentia design-system components.

## Global Constraints

- Migrations only add tables, columns, and indexes; never drop, delete, or rewrite user data.
- Seeds only fill missing foundation data and must never overwrite existing production roles or permissions.
- Store money as integer cents or an equivalent exact decimal representation; self-operated reconciliation has zero tolerance.
- Existing `渠道` shops are not silently converted to dealers; they remain explicitly unclassified until a permitted role confirms the new type.
- Self-operated shops use the configured warehouse amount field; dealer shops always use shop-specific SKU price × quantity.
- Dealer price matching uses the order payment date, falling back once per order to the earliest active outbound date.
- A missing dealer price quarantines the whole order while other orders in the batch continue.
- Package-level amounts repeated across SKU rows count once; the system never automatically allocates a package total across SKUs.
- Only posted sales orders appear in the refund workbench; unmatched or blocked orders cannot receive refunds.
- Refunds never change warehouse inventory or create warehouse receipt tasks.
- Draft and pending refunds do not affect sales; only confirmed refunds do.
- Locked-month business rows and original snapshots remain immutable and ordinary writes return 409; approved refund adjustments append a constrained successor version.
- All users may read sales operations by default after explicit production role provisioning; only `sales_assistant` and `system_admin` may create, modify, confirm, or approve these flows.
- Back-end permissions, validation, transactions, lock checks, and sensitive-field allowlists are the authoritative boundary.
- New sales-data writes remain behind the existing future-write capability until Task 14 completes UAT; the final release must verify the server capability explicitly instead of silently bypassing it.
- Every production behavior follows red-green-refactor, receives focused regression tests, and then passes `bash scripts/check-all.sh` plus `docker compose -f docker-compose.staging.yml config`.
- Final completion requires a fresh whole-branch review, full verification, commit, push, staging deployment, and live health/asset/API checks.

---

### Task 1: Sales Data Foundation And Readiness Surface

**Files:**
- Modify: `backend/src/db/migrate.ts`
- Modify: `backend/src/data/seed.ts`
- Modify: `backend/src/auth/pagePermissionMap.ts`
- Create: `backend/src/workflows/salesData/domain.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/tests/sales-data-foundation.test.ts`
- Modify: `backend/tests/page-permission-map.test.ts`
- Create: `frontend/src/api/services/salesData.ts`
- Create: `frontend/src/features/sales-ops/SalesDataImportPage.tsx`
- Create: `frontend/src/features/sales-ops/SalesDataImportPage.css`
- Create: `frontend/src/features/sales-ops/SalesDataImportPage.test.tsx`
- Modify: `frontend/src/app/routes.ts`
- Modify: `frontend/src/design-system/layout/Sidebar/reservedCenters.ts`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/i18n/zhCN.ts`
- Modify: `frontend/src/features/inventory/OutboundImportPage.tsx`
- Modify: `frontend/src/features/inventory/OutboundImportConflictPage.tsx`

**Interfaces:**
- Produces: `type MoneyCents = number` guarded by `moneyCents(value, label)` and `moneyFromDecimal(value, label)`.
- Produces: `GET /api/sales-data/readiness` returning `{ platformOrders, stagedOrders, postedOrders, blockingExceptions }`.
- Produces permissions: `salesData.view`, `salesData.import`, `dealerPrice.manage`, `salesRefund.manage`, `salesRefund.approve`, `salesException.manage`.
- Produces page keys: `sales.sales-data-import`, `sales.sales-exceptions`, `sales.sales-refunds`.

- [ ] **Step 1: Write failing foundation tests**

```ts
it('stores exact money as integer cents', () => {
  expect(moneyFromDecimal('59.40', '订单金额')).toBe(5940);
  expect(() => moneyFromDecimal('59.405', '订单金额')).toThrow('订单金额最多保留两位小数');
});

it('returns an empty sales-data readiness summary', async () => {
  const response = await requestAs('sales_assistant').get('/api/sales-data/readiness');
  expect(response.status).toBe(200);
  expect(response.body.data).toEqual({ platformOrders: 0, stagedOrders: 0, postedOrders: 0, blockingExceptions: 0 });
});
```

- [ ] **Step 2: Run the focused tests and verify RED**

Run: `cd backend && npm test -- tests/sales-data-foundation.test.ts tests/page-permission-map.test.ts`  
Expected: FAIL because the domain module, permissions, tables, and route do not exist.

- [ ] **Step 3: Add append-only schema and exact-money domain primitives**

Add empty foundation tables for platform-order batches/orders, staged order headers, posted sales lines, exceptions, dealer prices/import batches, refund records/lines/events, and locked-month successor versions. Each table has `id`, explicit indexed identity/status columns, `data_json`, timestamps, and no destructive migration logic.

Implement:

```ts
export type MoneyCents = number;
export function moneyFromDecimal(value: unknown, label: string): MoneyCents;
export function decimalFromMoney(cents: MoneyCents): number;
export function assertNonNegativeQuantity(value: unknown, label: string): number;
```

- [ ] **Step 4: Wire readiness API, permissions, route, sidebar, and empty page**

The page title is `销售数据导入中心`; it shows two import cards (`平台订单`, `仓库出库`) and the four readiness counts from the API. The authoritative route is `/sales/data-import` under the sales center and requires `salesData.view`. Reuse the existing outbound-import and conflict components inside the sales-owned flow; keep legacy inventory URLs as redirects rather than duplicate page ownership. Read-only users can view task history, while start/check/confirm actions require `salesData.import`.

- [ ] **Step 5: Run focused tests and verify GREEN**

Run: `cd backend && npm test -- tests/sales-data-foundation.test.ts tests/page-permission-map.test.ts && cd ../frontend && npm test -- src/features/sales-ops/SalesDataImportPage.test.tsx src/app/modules.test.tsx`  
Expected: PASS.

- [ ] **Step 6: Run full task verification**

Run: `bash scripts/check-all.sh && docker compose -f docker-compose.staging.yml config >/dev/null`  
Expected: exit 0.

- [ ] **Step 7: Commit**

```bash
git add backend frontend docs
git commit -m "feat: add sales data operations foundation"
```

---

### Task 2: Shop Settlement Type And Warehouse Amount Rules

**Files:**
- Modify: `backend/src/db/repositories/sqliteRepositories.ts`
- Modify: `backend/src/db/types.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/tests/sales-settlement-settings.test.ts`
- Modify: `frontend/src/api/services/platformShops.ts`
- Modify: `frontend/src/features/core/CorePages.tsx`
- Modify: `frontend/src/__tests__/admin-interaction-redesign.test.tsx`
- Create: `frontend/src/features/sales-ops/WarehouseSalesRulePanel.tsx`
- Create: `frontend/src/features/sales-ops/WarehouseSalesRulePanel.test.tsx`

**Interfaces:**
- Produces: `shopType: 'self_operated' | 'dealer' | 'unclassified'` on platform shop records.
- Produces: `GET/POST/PATCH /api/warehouse-sales-rules` with `{ warehouseId, templateType, amountField, amountGranularity, effectiveFrom, status }`.
- Allowed fields include the real defaults `货品成交总价` for 安徽润佳 and `买家实付` for 湖南郴州.

- [ ] **Step 1: Write failing settings tests**

```ts
it('preserves legacy channel shops as unclassified', async () => {
  const row = await loadLegacyChannelShop();
  expect(row.shopType).toBe('unclassified');
});

it('rejects a warehouse amount field outside the template allowlist', async () => {
  const response = await requestAs('sales_assistant').post('/api/warehouse-sales-rules').send({
    warehouseId: 'WH-HN-CZ', templateType: 'chenzhou', amountField: '任意金额', amountGranularity: 'package'
  });
  expect(response.status).toBe(400);
  expect(response.body.error.code).toBe('INVALID_WAREHOUSE_SALES_AMOUNT_FIELD');
});
```

- [ ] **Step 2: Verify RED**

Run: `cd backend && npm test -- tests/sales-settlement-settings.test.ts`  
Expected: FAIL because the shop type and rule APIs do not exist.

- [ ] **Step 3: Implement safe shop-type and warehouse-rule writes**

Use additive JSON fields and versioned rule rows. `category='渠道'` maps to `shopType='unclassified'` on read until explicitly saved. Shop-type writes and warehouse-rule writes require `dealerPrice.manage`; both `sales_assistant` and `system_admin` receive that permission through the explicit role-provisioning step.

- [ ] **Step 4: Add UI controls**

Rename the shop editor label to `店铺类型`; show `自营店铺`, `经销商店铺`, or `待确认类型`. Add warehouse rule rows to the existing sales data settings surface with field and granularity selectors.

- [ ] **Step 5: Verify GREEN and full checks**

Run: `cd backend && npm test -- tests/sales-settlement-settings.test.ts && cd ../frontend && npm test -- src/__tests__/admin-interaction-redesign.test.tsx src/features/sales-ops/WarehouseSalesRulePanel.test.tsx`  
Then: `bash scripts/check-all.sh && docker compose -f docker-compose.staging.yml config >/dev/null`  
Expected: all exit 0.

- [ ] **Step 6: Commit**

```bash
git add backend frontend
git commit -m "feat: configure shop settlement and warehouse sales rules"
```

---

### Task 3: Dealer SKU Price Versions

**Files:**
- Create: `backend/src/workflows/salesData/dealerPrices.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/tests/dealer-prices.test.ts`
- Modify: `frontend/src/api/services/salesData.ts`
- Create: `frontend/src/features/sales-ops/DealerPricePanel.tsx`
- Create: `frontend/src/features/sales-ops/DealerPricePanel.css`
- Create: `frontend/src/features/sales-ops/DealerPricePanel.test.tsx`
- Modify: `frontend/src/features/core/CorePages.tsx`

**Interfaces:**
- Produces: `DealerPriceRecord` keyed by `shopId + salesUnitId + [effectiveFrom,effectiveTo)`.
- Produces: `listDealerPrices`, `createDealerPriceVersion`, `archiveDealerPriceVersion`, `resolveDealerPrice`.
- Produces: `GET/POST /api/platform-shops/:shopId/dealer-prices` and `POST /api/dealer-prices/:priceId/archive`.

- [ ] **Step 1: Write failing price interval tests**

```ts
it('rejects overlapping active dealer price ranges', () => {
  createDealerPriceVersion(db, basePrice('2026-06-01', null), actor);
  expect(() => createDealerPriceVersion(db, basePrice('2026-06-15', null), actor)).toThrow('DEALER_PRICE_RANGE_CONFLICT');
});

it('resolves the left-closed right-open price interval', () => {
  expect(resolveDealerPrice(db, shopId, skuId, '2026-06-30')?.priceCents).toBe(4240);
  expect(resolveDealerPrice(db, shopId, skuId, '2026-07-01')?.priceCents).toBe(4490);
});
```

- [ ] **Step 2: Verify RED**

Run: `cd backend && npm test -- tests/dealer-prices.test.ts`  
Expected: FAIL because price services are absent.

- [ ] **Step 3: Implement versions and APIs**

Validate dealer shop type, active sales unit, exact cents, date ranges, no overlaps, archive-only lifecycle, transaction boundaries, price-field response sanitization, and audit events.

- [ ] **Step 4: Implement the shop detail price panel**

Show SKU, name, price, effective range, status, version, reason, and actions. Only `dealerPrice.manage` or `system_admin` sees write actions; read-only users see fields allowed by sensitive price permission.

- [ ] **Step 5: Verify GREEN and full checks**

Run: `cd backend && npm test -- tests/dealer-prices.test.ts && cd ../frontend && npm test -- src/features/sales-ops/DealerPricePanel.test.tsx`  
Then run the global verification command from Task 1 Step 6.

- [ ] **Step 6: Commit**

```bash
git add backend frontend
git commit -m "feat: add versioned dealer sku prices"
```

---

### Task 4: Dealer Price Workbook Check And Confirm

**Files:**
- Extend: `backend/src/workflows/salesData/dealerPrices.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/tests/dealer-price-import.test.ts`
- Extend: `frontend/src/features/sales-ops/DealerPricePanel.tsx`
- Extend: `frontend/src/features/sales-ops/DealerPricePanel.test.tsx`

**Interfaces:**
- Produces: `checkDealerPriceImport(rows, shopId, actor)` and `confirmDealerPriceImport(batchId, actor)`.
- Produces: `POST /api/dealer-price-import/check-file` and `POST /api/dealer-price-import/:batchId/confirm`.

- [ ] **Step 1: Write failing import tests**

Test a workbook with one addition, one future price change, one overlap, one invalid price, and one duplicate SKU/date. Assert check writes only the batch, confirmation rejects conflicts, and clean confirmation writes all versions in one transaction.

- [ ] **Step 2: Verify RED**

Run: `cd backend && npm test -- tests/dealer-price-import.test.ts`  
Expected: route 404 or missing workflow symbols.

- [ ] **Step 3: Implement check and confirm**

Parse only the allowlisted columns `货品编号`, `经销商单价`, `生效日期`, `失效日期`, `修改原因`; persist preview summaries without replacing price rows; recompute conflicts on confirm; use a transaction and idempotent batch status update.

- [ ] **Step 4: Implement UI import drawer**

Render counts for新增、调价、停用、冲突、错误 and a conflict table. Confirmation remains disabled until the latest server check is clean.

- [ ] **Step 5: Verify and commit**

Run focused backend/frontend tests, the global verification command, then:

```bash
git add backend frontend
git commit -m "feat: import dealer price workbooks safely"
```

---

### Task 5: Platform Order Import And Source Change Checks

**Files:**
- Create: `backend/src/workflows/salesData/platformOrders.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/tests/platform-order-import.test.ts`
- Extend: `frontend/src/api/services/salesData.ts`
- Extend: `frontend/src/features/sales-ops/SalesDataImportPage.tsx`
- Extend: `frontend/src/features/sales-ops/SalesDataImportPage.test.tsx`

**Interfaces:**
- Produces: `checkPlatformOrderImport`, `confirmPlatformOrderImport`, `listPlatformOrderBatches`, `getPlatformOrder`.
- Produces: `POST /api/platform-order-import/check-file`, `POST /api/platform-order-import/:batchId/confirm`, `GET /api/platform-order-import/batches`.
- Platform order key: `[platform, shopId, orderNo]`.

- [ ] **Step 1: Write failing platform import tests**

Cover explicit platform amount-field selection, string-preserved long order IDs, payment date parsing, exact cents, duplicate rows, source amount changes, refund reference fields that do not create refunds, and confirm idempotency.

- [ ] **Step 2: Verify RED**

Run: `cd backend && npm test -- tests/platform-order-import.test.ts`  
Expected: missing route/workflow failures.

- [ ] **Step 3: Implement platform order check/confirm**

Store the selected source field and refund reference separately. Confirmation upserts only through append-only source versions and marks a changed previously confirmed source as `source_change_pending`; it does not silently replace a posted sales snapshot.

- [ ] **Step 4: Add platform order import UI**

The platform card opens a task flow for platform, shop, month, amount-field selection, file check, change summary, and confirmation. Long order numbers display as strings.

- [ ] **Step 5: Verify and commit**

Run focused tests and global verification, then commit `feat: import platform order reconciliation data`.

---

### Task 6: Self-Operated Exact Reconciliation And Posting

**Files:**
- Create: `backend/src/workflows/salesData/reconciliation.ts`
- Modify: `backend/src/workflows/outboundImport.ts`
- Modify: `backend/src/app.ts`
- Modify: `backend/tests/outbound-import.test.ts`
- Create: `backend/tests/self-operated-sales-reconciliation.test.ts`
- Extend: `frontend/src/api/services/salesData.ts`
- Extend: `frontend/src/features/sales-ops/SalesDataImportPage.tsx`
- Extend: `frontend/src/features/sales-ops/SalesDataImportPage.test.tsx`

**Interfaces:**
- Produces: `reconcileSalesOrder(db, orderKey, actor)` and `reconcileOutboundBatch(db, batchId, actor)`.
- Produces staged states `waiting_platform`, `waiting_outbound`, `amount_short`, `amount_over`, `identity_conflict`, `ready`, `posted`.
- Self-operated exact equality compares integer cents only.

- [ ] **Step 1: Write failing exact-reconciliation tests**

Use two warehouse fixtures where split amounts sum exactly, short by one cent, and exceed by one cent. Assert exact posting only for equality, no partial order lines, and idempotent reruns.

- [ ] **Step 2: Verify RED**

Run: `cd backend && npm test -- tests/self-operated-sales-reconciliation.test.ts`  
Expected: missing reconciliation module and no posted lines.

- [ ] **Step 3: Implement staged aggregation and posting**

Extend outbound check/confirm so the configured allowlisted amount cell is parsed into exact cents and the confirmed line stores `sourceAmountCents`, `sourceAmountField`, and `amountGranularity` snapshots in explicit columns or the allowlisted line JSON. Aggregate active outbound rows by normalized shop/order. Apply warehouse amount granularity: line amounts sum per line; package amounts dedupe by shop/order/express. Build all posted sales lines and the staged header in one transaction only after exact order closure.

- [ ] **Step 4: Surface task status in the import center**

Show platform amount, computed warehouse amount, exact difference, packages, warehouses, and the user-facing state inside `/sales/data-import`. Move the conflict child flow to sales page ownership and retain legacy redirects. No “ignore difference” action exists.

- [ ] **Step 5: Verify and commit**

Run focused tests, existing outbound-import tests, global checks, then commit `feat: reconcile self operated sales exactly`.

---

### Task 7: Dealer Order Pricing And Missing-Price Quarantine

**Files:**
- Extend: `backend/src/workflows/salesData/reconciliation.ts`
- Extend: `backend/tests/self-operated-sales-reconciliation.test.ts`
- Create: `backend/tests/dealer-sales-reconciliation.test.ts`
- Extend: `frontend/src/features/sales-ops/SalesDataImportPage.tsx`
- Extend: `frontend/src/features/sales-ops/SalesDataImportPage.test.tsx`

**Interfaces:**
- Produces dealer staged states `price_missing`, `reference_amount_warning`, `ready`, `posted`.
- Produces immutable posted-line fields `shopTypeSnapshot`, `unitPriceCents`, `priceVersionId`, `pricingDate`, `pricingDateSource`.

- [ ] **Step 1: Write failing dealer posting tests**

Cover warehouse amount zero/nonzero, dealer price authority, payment-date selection, order-level earliest outbound fallback, one missing SKU quarantining the entire order, another order posting in the same batch, and automatic re-reconciliation after price creation.

- [ ] **Step 2: Verify RED**

Run: `cd backend && npm test -- tests/dealer-sales-reconciliation.test.ts`  
Expected: dealer rows are not priced and no quarantine exists.

- [ ] **Step 3: Implement dealer pricing and snapshots**

Resolve a single order pricing date, require prices for every active sales unit, save reference warehouse/platform amounts only as warnings, and post all lines atomically.

- [ ] **Step 4: Add missing-price UI and retry action**

Show each missing shop/SKU/date and link to the shop price panel. `重新计算` calls the server and cannot locally clear the exception.

- [ ] **Step 5: Verify and commit**

Run focused tests and global checks, then commit `feat: price dealer outbound sales`.

---

### Task 8: Late Shipments, Package Amounts, And Product Combinations

**Files:**
- Extend: `backend/src/workflows/salesData/reconciliation.ts`
- Modify: `backend/src/workflows/outboundImport.ts`
- Create: `backend/tests/sales-order-reaggregation.test.ts`
- Modify: `frontend/src/api/services/salesData.ts`
- Extend: `frontend/src/features/sales-ops/SalesDataImportPage.tsx`

**Interfaces:**
- Produces: `reaggregateAffectedOrders(sourceChange)` with versioned unposted/posted behavior.
- Consumes existing `sales_unit_components` to match configured combination sales units.
- Produces exception `amount_attribution_pending` when a multi-SKU package cannot match a combination.

- [ ] **Step 1: Write failing reaggregation tests**

Cover warehouse A before warehouse B, outbound before platform order, a superseding batch, duplicate source identity, repeated package amount over multiple SKU rows, configured combination match, unmatched combination, and locked-month late arrival.

- [ ] **Step 2: Verify RED**

Run: `cd backend && npm test -- tests/sales-order-reaggregation.test.ts`  
Expected: late sources do not produce the required versions/states.

- [ ] **Step 3: Implement idempotent reaggregation**

Track source outbound line IDs on staged/posted lines. Unlocked orders append a recalculation version; locked orders create a constrained historical-source adjustment request. Package total is counted once. A combination match creates one combination sales line while retaining component quantities as trace data.

- [ ] **Step 4: Verify and commit**

Run focused tests, outbound regressions, global checks, then commit `feat: reaggregate split and cross warehouse sales`.

---

### Task 9: Sales Exception Center

**Files:**
- Create: `backend/src/workflows/salesData/exceptions.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/tests/sales-exceptions.test.ts`
- Extend: `frontend/src/api/services/salesData.ts`
- Create: `frontend/src/features/sales-ops/SalesExceptionPage.tsx`
- Create: `frontend/src/features/sales-ops/SalesExceptionPage.css`
- Create: `frontend/src/features/sales-ops/SalesExceptionPage.test.tsx`
- Modify: `frontend/src/app/routes.ts`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/design-system/layout/Sidebar/reservedCenters.ts`

**Interfaces:**
- Produces paged/filterable exceptions with `severity: 'blocking' | 'warning'` and server-owned status.
- Produces `GET /api/sales-exceptions`, `GET /api/sales-exceptions/:id`, `POST /api/sales-exceptions/:id/recalculate`.

- [ ] **Step 1: Write failing exception API/page tests**

Assert blocking and warning classifications, order/shop/SKU filters, read-only source details, permission-gated recalculate, server state refresh, and no manual “resolved” write.

- [ ] **Step 2: Verify RED**

Run focused backend and frontend test files; expect missing route/page failures.

- [ ] **Step 3: Implement API and page**

The page uses summary cards, filter bar, compact data table, and detail drawer. Resolution links go to shop pricing, store aliases, source import tasks, or product combination maintenance. Recalculation outcome is authoritative.

- [ ] **Step 4: Verify and commit**

Run focused tests and global checks, then commit `feat: add sales exception center`.

---

### Task 10: Net Sales Dashboard

**Files:**
- Create: `backend/src/workflows/salesData/dashboard.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/tests/sales-dashboard-v2.test.ts`
- Modify: `frontend/src/api/services/salesData.ts`
- Modify: `frontend/src/features/sales-ops/SalesDashboardPage.tsx`
- Modify: `frontend/src/features/sales-ops/SalesDashboardPage.css`
- Modify: `frontend/src/features/sales-ops/SalesDashboardPage.test.tsx`

**Interfaces:**
- Produces `GET /api/sales-dashboard-v2/summary`, `/trend`, `/dimensions`, and `/data-quality`.
- Summary fields: `grossSalesCents`, `grossQuantity`, `confirmedRefundCents`, `returnedQuantity`, `netSalesCents`, `netQuantity`.

- [ ] **Step 1: Write failing dashboard tests**

Assert net formulas, dealer/self totals, combination price display, platform/shop/shopType/SKU/combination/warehouse/date filters, sorting, blocked-order exclusion, and visible incomplete-data counts.

- [ ] **Step 2: Verify RED**

Run: `cd backend && npm test -- tests/sales-dashboard-v2.test.ts` and the focused frontend dashboard test.  
Expected: v2 endpoints and KPI fields are missing.

- [ ] **Step 3: Implement read models and dashboard UI**

Aggregate only active posted versions and confirmed refund effects. Keep price-sensitive fields behind existing field-view boundaries. Replace the old main KPI order with net sales and net quantity while preserving gross/refund/return decomposition.

- [ ] **Step 4: Verify and commit**

Run focused tests, existing profit/dashboard regressions, global checks, then commit `feat: show net sales operations dashboard`.

---

### Task 11: Refund Order Search And Draft Workflow

**Files:**
- Create: `backend/src/workflows/salesData/refunds.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/tests/sales-refund-workbench.test.ts`
- Extend: `frontend/src/api/services/salesData.ts`
- Create: `frontend/src/features/sales-ops/RefundWorkbenchPage.tsx`
- Create: `frontend/src/features/sales-ops/RefundWorkbenchPage.css`
- Create: `frontend/src/features/sales-ops/RefundWorkbenchPage.test.tsx`
- Modify: `frontend/src/app/routes.ts`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/design-system/layout/Sidebar/reservedCenters.ts`

**Interfaces:**
- Produces `GET /api/refund-workbench/orders` and `GET /api/refund-workbench/orders/:orderId`.
- Produces `POST /api/sales-refund-records`, `PATCH /api/sales-refund-records/:id`, `POST /api/sales-refund-records/:id/submit`.
- Draft status machine: `draft -> pending -> confirmed -> reversed`.

- [ ] **Step 1: Write failing draft tests**

Cover backend pagination and filters, posted-only orders, detailed refundable lines, SKU selection, whole-order selection, multiple drafts, unmatched-order rejection, draft/pending no dashboard effect, and role write permissions.

- [ ] **Step 2: Verify RED**

Run focused backend and frontend refund tests; expect missing routes/components.

- [ ] **Step 3: Implement workbench and draft state**

Use a large searchable table with a right-side detail drawer. Persist amounts in cents, line IDs rather than only SKU codes, notes, refund type, handler, and append-only events for each transition.

- [ ] **Step 4: Verify and commit**

Run focused tests and global checks, then commit `feat: add sales refund workbench`.

---

### Task 12: Confirmed Refunds For Open Months

**Files:**
- Extend: `backend/src/workflows/salesData/refunds.ts`
- Extend: `backend/src/workflows/salesData/dashboard.ts`
- Extend: `backend/tests/sales-refund-workbench.test.ts`
- Extend: `backend/tests/sales-dashboard-v2.test.ts`
- Extend: `frontend/src/features/sales-ops/RefundWorkbenchPage.tsx`
- Extend: `frontend/src/features/sales-ops/RefundWorkbenchPage.test.tsx`

**Interfaces:**
- Produces `POST /api/sales-refund-records/:id/confirm`.
- Confirmation validates refundable cents and quantities per sales line and groups effects by line settlement month.

- [ ] **Step 1: Write failing confirmation tests**

Cover actual manual refund amounts, cumulative over-refund rejection, over-return rejection, only-refund preserving quantity, return-refund reducing quantity, multiple refunds, open-month original attribution, no inventory row changes, and atomic rollback.

- [ ] **Step 2: Verify RED**

Run the focused refund/dashboard tests and confirm expected missing behavior.

- [ ] **Step 3: Implement open-month confirmation**

Lock the selected refund and sales-line context in one synchronous transaction, append a confirmed event, persist line effects, and leave gross sales facts immutable. Never call inventory repositories.

- [ ] **Step 4: Update UI and verify**

Display original, confirmed, and remaining refundable values per line; confirm requires an explicit dialog. Run focused tests and global checks.

- [ ] **Step 5: Commit**

Commit `feat: confirm open month sales refunds`.

---

### Task 13: Locked-Month Adjustments, Approval, And Reversals

**Files:**
- Extend: `backend/src/workflows/salesData/refunds.ts`
- Modify: `backend/src/workflows/trialWorkflows.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/tests/sales-refund-adjustments.test.ts`
- Extend: `frontend/src/features/sales-ops/RefundWorkbenchPage.tsx`
- Extend: `frontend/src/features/sales-ops/RefundWorkbenchPage.test.tsx`

**Interfaces:**
- Confirmation for locked lines creates immutable `pending_adjustment` rows only.
- Produces `POST /api/sales-refund-adjustments/:id/approve` and `POST /api/sales-refund-records/:id/reverse`.
- Approval payload contains only confirmation intent/reason; server derives amount, lines, and months from the confirmed refund request.

- [ ] **Step 1: Write failing locked-month tests**

Assert ordinary locked-month writes return 409, refund confirmation leaves original rows/snapshot byte-for-byte unchanged, pending request has derived values, same sales-assistant user may approve, approval appends a successor version, replay is idempotent, direct arbitrary payload is ignored/rejected, and reversal appends inverse effects.

- [ ] **Step 2: Verify RED**

Run: `cd backend && npm test -- tests/sales-refund-adjustments.test.ts`  
Expected: no adjustment-version workflow exists.

- [ ] **Step 3: Implement constrained successor versions**

Keep the existing lock guard for all generic monthly writes. The special approval service consumes one pending request, verifies `salesRefund.approve`, derives immutable effects, and appends a successor read-model version without updating the locked snapshot.

- [ ] **Step 4: Add approval/reversal UI**

Sales assistants and system administrators see explicit review/confirm actions. The drawer shows original locked version, pending effects, successor version, handler, confirmer, approver, timestamps, and reasons.

- [ ] **Step 5: Verify and commit**

Run focused month-close/refund tests, global checks, then commit `feat: add locked month refund adjustment versions`.

---

### Task 14: Production Role Provisioning, UAT, And Release Hardening

**Files:**
- Modify: `backend/src/data/seed.ts`
- Modify: `backend/src/auth/pagePermissionMap.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/tests/sales-data-permissions.test.ts`
- Modify: `frontend/src/__tests__/app-routing.test.tsx`
- Modify: `frontend/src/__tests__/admin-interaction-redesign.test.tsx`
- Modify: `docs/api/openapi.yaml`
- Modify: `docs/reports/chinese-uat-checklist.md`

**Interfaces:**
- Existing production roles are never overwritten by migration/seed.
- New permission definitions are discoverable in role management.
- Explicit administrator role updates assign read permissions to current roles and write permissions only to `sales_assistant` and `system_admin`.

- [ ] **Step 1: Write failing permission matrix tests**

Assert all active role fixtures can read after explicit provisioning; `sales_assistant` and `system_admin` can perform every sales write/confirm/approve action; other roles receive 403; page visibility can suppress reads; sensitive prices remain hidden without field permission.

- [ ] **Step 2: Verify RED**

Run focused backend/frontend permission tests and confirm the target matrix fails before provisioning support.

- [ ] **Step 3: Implement safe permission discovery and provisioning path**

Add new permissions to the canonical vocabulary and page mappings. Do not update existing role rows in migration or seed. Add a role-management release checklist/API-driven admin procedure that records the explicit role edits in audit logs.

- [ ] **Step 4: Update API and Chinese UAT documentation**

Document the new routes, request/response allowlists, exact error codes, role matrix, self/dealer fixtures, package amount semantics, refund states, and locked-month successor-version checks.

- [ ] **Step 5: Run complete verification**

```bash
bash scripts/check-all.sh
docker compose -f docker-compose.staging.yml config >/dev/null
```

Expected: exit 0 with frontend/backend typecheck, tests, build, lint, and audit all passing.

- [ ] **Step 6: Run sanitized end-to-end fixture verification**

Use minimized fixtures derived from the three June workbooks. Assert self exact closure, dealer zero warehouse amount posting, split/cross-warehouse idempotency, package amount dedupe, combination attribution, price-missing quarantine, open refund, locked refund adjustment, and all dashboard formulas without retaining PII.

- [ ] **Step 7: Verify release capability and page ownership**

Confirm the staging environment explicitly enables the guarded sales-data write capability before UAT. Verify `/sales/data-import` is authoritative, legacy inventory import URLs redirect, and no duplicate inventory-center navigation entry remains.

- [ ] **Step 8: Commit**

```bash
git add backend frontend docs
git commit -m "test: complete sales operations release coverage"
```

---

## Final Review And Deployment

- [ ] Generate a review package from the branch merge base through HEAD and dispatch a fresh whole-branch reviewer against the PRD and this plan.
- [ ] Fix every Critical and Important finding with focused regression tests, then re-review until clean.
- [ ] Re-run `bash scripts/check-all.sh` and `docker compose -f docker-compose.staging.yml config` after the last fix.
- [ ] Confirm `git diff --check`, no unexpected files, and no production data changes.
- [ ] Fast-forward or merge the reviewed branch to `main` without rewriting user work.
- [ ] Push `main` to `origin` and verify `git ls-remote origin refs/heads/main` matches local HEAD.
- [ ] Push `main:codex/ui-system-p1-6-complete` when the deployment branch is worktree-locked.
- [ ] SSH using the repository `core.sshCommand`, fast-forward `/opt/cogentia/current`, preserve the server `.env` and database, run `bash scripts/require-staging-env.sh`, then `bash scripts/staging-up.sh`.
- [ ] Verify `http://127.0.0.1:18080/health`, `https://111.231.23.215/cogentia/health`, the sales-data routes/assets, and read-only API behavior for the three role classes.
- [ ] Report the deployed commit, verification commands, live status, and any explicit production role-provisioning action still requiring an administrator click.
