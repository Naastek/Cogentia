# Cogentia Full Audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Audit Cogentia frontend, backend/API, compatibility behavior, SQLite data quality, and dead UI/code, then fix confirmed safe issues with tests and full verification.

**Architecture:** Use repeatable local audit scripts before making fixes. Keep browser/API checks on a temporary SQLite database to avoid exposing real business data in screenshots; keep real data inspection backup-first and dry-run only. Consolidate explorer findings, implement only confirmed low-risk fixes, and list uncertain cleanup as candidates.

**Tech Stack:** Vite, React 19, TypeScript, Express 4, Node legacy SQLite API, Vitest, Playwright via temporary `npx --package playwright`.

## Global Constraints

- Read `AGENTS.md`, `CLAUDE.md`, `README.md`, `UI_SYSTEM_CONTRACT.md`, and `docs/api/README.md` before code edits.
- Never run `git reset --hard`, `git checkout -- <file>`, or delete/reset any database.
- Before any SQLite audit against local data, create an online backup using `scripts/backup-sqlite.sh --local`.
- Database cleanup remains dry-run unless the user confirms an explicit candidate, impact, backup, and rollback plan.
- Do not disclose secrets, tokens, hashes, passwords, contact details, costs, prices, profits, commissions, or sensitive amount values in reports.
- Critical/High/Medium fixes need minimal regression tests.
- Final verification must include backend and frontend `typecheck`, `test`, `build`, `lint`, `npm audit`, plus `docker compose -f docker-compose.staging.yml config`.

---

### Task 1: Baseline And Audit Entrypoints

**Files:**
- Create: `scripts/audit-frontend-screenshots.mjs`
- Create: `scripts/audit-api-smoke.mjs`
- Create: `scripts/audit-db-dry-run.mjs`
- Modify: none

**Interfaces:**
- Produces: repeatable reports under `output/audit/<timestamp>/`.
- Produces: local temporary DBs only under `output/audit/**/runtime/`.

- [ ] **Step 1: Record baseline**

Run:

```bash
git status --short --branch
node --version
node -e "console.log(require('./backend/package.json').scripts)"
node -e "console.log(require('./frontend/package.json').scripts)"
```

Expected: clean or intentionally documented worktree, Node 24+ or 25+, and scripts for typecheck/test/build/lint/audit.

- [ ] **Step 2: Create SQLite backup**

Run:

```bash
bash scripts/backup-sqlite.sh --local
```

Expected: prints a verified backup path with `integrity_check=ok`.

- [ ] **Step 3: Add audit scripts**

Add scripts that:
- start temporary frontend/backend runtime for browser screenshots;
- run API boundary smoke checks against a temporary runtime;
- query only a verified SQLite backup for data-quality candidates.

- [ ] **Step 4: Run initial audits**

Run:

```bash
npx --yes --package playwright node scripts/audit-frontend-screenshots.mjs
node scripts/audit-api-smoke.mjs
node scripts/audit-db-dry-run.mjs --db <verified-backup-path>
```

Expected: reports and screenshots under `output/audit/`; no writes to the real database.

### Task 2: Consolidate Findings

**Files:**
- Create: `docs/reports/cogentia-full-audit-2026-07-07.md`

**Interfaces:**
- Consumes: script reports and explorer outputs.
- Produces: issue list with severity, location, symptom, cause, fix, verification.

- [ ] **Step 1: Classify findings**

Use Critical / High / Medium / Low. Treat data loss, authorization bypass, sensitive leakage, and locked-month writes as High or Critical.

- [ ] **Step 2: Separate known technical debt**

Known CLAUDE items, such as unopened finance module empty profit snapshots and static frontend month-close lock display, are not cleanup candidates unless they cause a confirmed current bug.

### Task 3: Fix Confirmed Compatibility/API/UI Bugs

**Files:**
- Modify only files implicated by confirmed findings.
- Test files must live beside existing backend/frontend Vitest suites.

**Interfaces:**
- Produces: minimal patches with regression tests.

- [ ] **Step 1: Write failing regression tests for each confirmed Medium+ issue**

Run targeted tests and confirm they fail before implementation.

- [ ] **Step 2: Implement smallest safe fix**

Follow existing repository patterns. Do not weaken permissions, validation, masking, audit, or lock checks.

- [ ] **Step 3: Verify targeted tests pass**

Run the smallest relevant `npm test -- <file>` command first.

### Task 4: Final Verification And Report

**Files:**
- Modify: `docs/reports/cogentia-full-audit-2026-07-07.md`

**Interfaces:**
- Consumes: final script outputs, test outputs, git diff.
- Produces: final audit report.

- [ ] **Step 1: Re-run screenshot/API/DB audit scripts**

Expected: before/after screenshot paths and updated reports.

- [ ] **Step 2: Run required verification**

Run:

```bash
cd backend && npm run typecheck && npm test && npm run build && npm run lint && npm audit
cd frontend && npm run typecheck && npm test && npm run build && npm run lint && npm audit
docker compose -f docker-compose.staging.yml config
```

Expected: all pass; any blocker is reported plainly.

- [ ] **Step 3: Final report**

Include changed files, test commands, screenshot paths, database backup and dry-run status, executed or pending cleanup decisions, and remaining risks.
