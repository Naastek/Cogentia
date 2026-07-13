# Cogentia Security Findings Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the 26 validated Cogentia security, data-integrity, backup, compatibility, and design-risk findings.

**Architecture:** Enforce security invariants at backend boundaries first: authorization, masking, validation, transactions, and lock checks. Keep frontend changes as defensive UX/state consistency improvements, not primary security boundaries. Prefer focused regression tests that fail on the current behavior before implementation.

**Tech Stack:** Express 4, TypeScript, Vitest, Supertest, React 19, Vite, SQLite legacy SQLite API, Docker/Nginx.

---

### Task 1: Backend Masking, RBAC, Audit, And Session Controls

**Files:**
- Modify: `backend/src/app.ts`
- Modify: `backend/src/auth/token.ts`
- Modify: `backend/src/middleware/requestContext.ts`
- Modify: `backend/src/db/repositories/sqliteRepositories.ts`
- Modify: `backend/src/db/types.ts`
- Modify: `backend/src/data/seed.ts`
- Test: `backend/tests/api.test.ts`
- Test: `backend/tests/auth.test.ts`

- [ ] **Step 1: Write failing backend security tests**

Add tests that prove:
- `quote.view` without `quote.field.view` cannot see `fixedFee`, `commissionEstimate`, `belowFloor`, or floor-derived status.
- `cost.edit`/`price.edit` without `product.field.view` cannot obtain inherited snapshot fields in POST responses.
- `system.view` alone cannot mutate users or roles.
- audit rows redact sensitive payload fields for viewers without matching field permissions.
- logout/password change invalidate previous tokens; login throttling rejects repeated failed attempts; initial-password users cannot call protected APIs before password reset except auth endpoints.

- [ ] **Step 2: Run focused tests and verify RED**

Run: `npm test -- api.test.ts auth.test.ts`

Expected: new tests fail for the current vulnerable behavior.

- [ ] **Step 3: Implement minimal backend controls**

Add deny-by-default field sanitizers for quote, snapshot, profit, and audit payloads. Split `system.view` from write permissions such as `user.manage`, `role.manage`, `platformShop.manage`, and `audit.view`. Add token version/session id validation, logout revocation, password-change invalidation, password-reset enforcement, and login rate limiting.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npm test -- api.test.ts auth.test.ts`

Expected: backend security tests pass.

### Task 2: Backend Data Integrity, Transactions, Import, Month Close, And Numeric Validation

**Files:**
- Modify: `backend/src/app.ts`
- Modify: `backend/src/workflows/trialWorkflows.ts`
- Modify: `backend/src/db/repositories/sqliteRepositories.ts`
- Test: `backend/tests/trial-workflows.test.ts`
- Test: `backend/tests/api.test.ts`

- [ ] **Step 1: Write failing integrity tests**

Add tests that prove:
- sales import confirmation rejects batches with validation errors.
- locked months reject corrections, performance attribution, commission snapshots, quotes, and expense rows for the same settlement month.
- quote replacement is atomic enough to preserve the active quote on insertion failure.
- negative or out-of-range financial numbers are rejected.

- [ ] **Step 2: Run focused tests and verify RED**

Run: `npm test -- trial-workflows.test.ts api.test.ts`

Expected: tests fail against current behavior.

- [ ] **Step 3: Implement integrity controls**

Reject invalid import confirmation, add a shared locked-month guard, wrap quote/month-close multi-table writes in transactions, and validate amounts/rates/ratios against explicit ranges.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npm test -- trial-workflows.test.ts api.test.ts`

Expected: integrity tests pass.

### Task 3: Persistence, Backup, Runtime, And Deployment Hardening

**Files:**
- Modify: `backend/src/config.ts`
- Modify: `backend/src/db/migrate.ts`
- Modify: `backend/src/db/seed.ts`
- Modify: `backend/Dockerfile`
- Modify: `frontend/Dockerfile`
- Modify: `docker-compose.staging.yml`
- Modify: `.env.example`
- Modify: `backend/.env.staging.example`
- Modify: `scripts/staging-up.sh`
- Modify: `scripts/backup-sqlite.sh`
- Modify: `README.md`
- Test: `backend/tests/db.test.ts`
- Test: `backend/tests/runtime-warning-policy.test.ts`

- [ ] **Step 1: Write failing config and persistence tests**

Add tests for rejecting placeholder `AUTH_SECRET`, guarding destructive migration rewrites with app metadata, and documenting a WAL-safe Docker backup command.

- [ ] **Step 2: Run focused tests and verify RED**

Run: `npm test -- db.test.ts runtime-warning-policy.test.ts`

Expected: new tests fail where current config or migration behavior is unsafe.

- [ ] **Step 3: Implement deployment hardening**

Reject known placeholder secrets in production, require bootstrap credential rotation, gate destructive data rewrites behind one-time metadata, switch Docker images to Node 24 LTS, and update backup docs/scripts to use SQLite `.backup` inside the Docker volume context.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npm test -- db.test.ts runtime-warning-policy.test.ts`

Expected: config and persistence tests pass.

### Task 4: Frontend Security State, Routing, Exports, Import Bounds, And Confirmation UX

**Files:**
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/api/client.ts`
- Modify: `frontend/src/api/services/auth.ts`
- Modify: `frontend/src/features/core/CorePages.tsx`
- Modify: `frontend/src/features/product/ProductDetailPage.tsx`
- Modify: `frontend/src/features/product/productBulkMaintenance.ts`
- Modify: `frontend/src/features/product/costModel.ts`
- Modify: `frontend/src/features/profit/ProfitDashboardPage.tsx`
- Modify: `frontend/src/features/sales-ops/ChannelQuotePage.tsx`
- Modify: `frontend/src/design-system/components/ConfirmDialog/Component.tsx`
- Modify: `frontend/src/design-system/components/DataTable/Component.tsx`
- Test: `frontend/src/__tests__/app-routing.test.tsx`
- Test: `frontend/src/__tests__/admin-interaction-redesign.test.tsx`
- Test: `frontend/src/features/product/productBulkMaintenance.test.ts`
- Test: `frontend/src/features/product/costModel.test.ts`
- Test: `frontend/src/design-system/__tests__/foundation.test.tsx`

- [ ] **Step 1: Write failing frontend tests**

Add tests for unknown route permission guarding, local imported-sales cleanup on logout, rejected admin writes not updating UI, export masking by field permission, workbook sheet row caps, formula grammar/length rejection, DataTable sensitive render masking, and ConfirmDialog accessibility behavior.

- [ ] **Step 2: Run focused frontend tests and verify RED**

Run: `npm test -- app-routing.test.tsx admin-interaction-redesign.test.tsx productBulkMaintenance.test.ts costModel.test.ts foundation.test.tsx`

Expected: new tests fail for existing behavior.

- [ ] **Step 3: Implement frontend fixes**

Guard fallback routes, avoid persistent token/local sales leakage where possible, clear local import cache on logout, await admin API mutations before state updates, centralize export masking, cap workbook sheets before applying writes, replace unsafe formula evaluation with a bounded arithmetic parser, make sensitive DataTable masking precede custom render, and improve ConfirmDialog modal semantics.

- [ ] **Step 4: Run focused frontend tests and verify GREEN**

Run: `npm test -- app-routing.test.tsx admin-interaction-redesign.test.tsx productBulkMaintenance.test.ts costModel.test.ts foundation.test.tsx`

Expected: frontend tests pass.

### Task 5: Headers, OpenAPI, Dependency Audit, And Full Verification

**Files:**
- Modify: `frontend/nginx.conf`
- Modify: `docs/api/openapi.yaml`
- Modify: `frontend/package.json`
- Modify: `frontend/package-lock.json`
- Modify: `backend/package.json`
- Modify: `backend/package-lock.json`

- [ ] **Step 1: Add static checks where practical**

Add or update tests/checks that verify security headers are present in Nginx config and OpenAPI contains auth security schemes plus write endpoints.

- [ ] **Step 2: Implement final hardening**

Add Nginx security headers, update OpenAPI for actual secured write surfaces, and run `npm audit fix` or explicit dependency upgrades to clear the esbuild advisory when compatible.

- [ ] **Step 3: Run full verification**

Run: `bash scripts/check-all.sh /Users/junyu/DevProjects/Cogentia`

Expected: frontend install/typecheck/test/build/lint and backend install/typecheck/test/build/lint all pass with no high-impact audit regressions.

- [ ] **Step 4: Re-run security spot checks**

Run targeted `rg` checks for the original risky constructs and verify every remaining occurrence is intentionally controlled or documented.
