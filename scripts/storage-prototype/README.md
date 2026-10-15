# Synthetic source storage experiment

Base: Cogentia `0d26e1c`; source data/API behavior matches audited `126473c`. These standalone scripts are not imported by production code or migrations. The codec and synthetic smoke use in-memory data only. The explicitly invoked `pg-*` drivers below use the owned local PostgreSQL experiment and Docker metadata; they must not be pointed at production or another task's environment.

All seven experiment files are now part of the unified integration candidate. This preserves both encoding alternatives and their evidence. The separate formal implementation and pending validation are described in [outbound source storage](../../docs/outbound-source-storage.md); the measured regressions below still require new measurements against that implementation. The standalone codec tests are included by the root `npm test` entry through `scripts/storage-prototype.test.mjs`.

`legacy-reference/` preserves the earlier batch/pin reference module and its 20 lightweight regression cases. Its `version: 1` pointer is a different, unpublished experiment protocol; production readers must not silently accept it as the formal artifact protocol. It is outside the backend build and is not a migration or a production feature flag. To rerun this historical test separately using the existing backend dependencies (no PostgreSQL):

```sh
backend/node_modules/.bin/vitest run --config scripts/storage-prototype/legacy-reference/vitest.config.mjs
```

The remaining results describe the earlier experiments, not the current formal implementation.

```sh
node --test scripts/storage-prototype/source-codec.test.mjs
node scripts/storage-prototype/synthetic-smoke.mjs --run-synthetic
node scripts/storage-prototype/synthetic-smoke.mjs --run-synthetic --sparse
```

The codec preserves a versioned dictionary, warehouse/parser/schema identity, typed cells, explicit null/blank/zero/boolean, missing fields, stable sourceIndex and repeated displayed rowNo. It decodes to the existing canonical source JSON before checking its digest. A legacy envelope preserves rows-only historical batches exactly; it never fabricates missing raw source fields. Five synthetic legacy batches exercise that boundary.

The in-memory registry demonstrates immutable artifact references, warehouse separation, separate mapping versions/attempts and restoration of audit hashes. It is intentionally **not** a PostgreSQL repository or an authorization implementation. Existing RBAC, monthly locks, package grouping, refund conflicts, sensitive fields and actual source-repair APIs have not been exercised by it. A caller-supplied projection in the test only demonstrates version preservation, not real financial recalculation.

The default fixture uses 256 rows × 127 columns with synthetic Chinese column names and mixed values. Format 1 stores index/value pairs. Format 2 stores a dense value array, with explicit column positions only for rows missing fields; both preserve the same decoded source digest and keep the legacy reader. The default registry remains on format 1, so adding the format 2 comparison does not silently migrate an artifact.

Format 1 reduced raw JSON but made gzip slightly larger. The wide complete-column fixture favors format 2; `--sparse` varies each row's present columns to check the other case. Neither is a selected final format or proof of PostgreSQL savings. Do not adopt a format on raw bytes alone.

## Initial resource-gated plan (storage phase now measured below)

1. Agree a quiet window; use one explicitly isolated local `cogentia-local` PostgreSQL 17 database/schema with a task owner marker. Prefer an approved already-isolated healthy environment. Do not restart or take ownership of another thread's PostgreSQL/container.
2. Start with 10,000 synthetic rows, compare current source+matched+business JSONB to immutable source references and dictionary candidates. Budget at most ~1 GiB additional volume/backup artifacts, 1 GiB DB memory, 1–2 CPUs; confirm actual capacity before starting. No production database copy.
3. Measure pg_total_relation_size including TOAST/indexes, `pg_dump -Fc` + `pg_restore --list` and actual isolated restore, WAL volume, transaction peaks, and source/detail/export/recompute timings. Do not substitute gzip(JSON) for pg_dump results.
4. Keep the five synthetic legacy batches while adding new representation. Verify source digests, historical mapping results, row counts, permissions and lock behavior through the real backend/API/browser journey, with authorized local fixtures. Keep all local sample data/volumes afterwards; stop only owned services.
5. Separately create a synthetic `(batch_id,row_no)` primary key and duplicate ordinary index. Compare plans and workload before/after removing **only that synthetic ordinary index**. Never drop the real project index or put DROP in default migrations. Index bytes do not predict logical-backup bytes.

Full `scripts/check-all.sh`, PostgreSQL measurements and authenticated local journeys are intentionally pending while the integration threads diagnose checkpoint/connection failures. Lightweight tests are not release acceptance. No production migration, commit, push or deployment is included.

The parent subsequently authorized PostgreSQL independently of the QEMU-blocked PDF stage. Six storage variants have now passed on isolated PostgreSQL17.11: original, dictionary+reference, and reference-only, each with TEXT and JSONB source columns. Each has10,000 synthetic rows; real relation/TOAST/index sizes, WAL, custom dumps and full restored table digests are recorded. Reference-only reduces total relations by36.20%/33.86% in this100%-matched fixture, but fully reconstructed reads cost more. Dictionary encoding makes the source tables larger despite shorter raw JSON. These are synthetic measurements, not production savings or business acceptance.

`pg-benchmark.mjs` pins the owned container identity, loopback binding and `cogentia-local` database; it cannot accept a production URL. It uses read-only existing `pg` code via `--pg-module`, and expects its owned container's `/result` to mount the parent of new `--output <parent>/measurements` or `--reference-only --output <parent>/measurements-ref`. Never rerun CREATE against the retained schemas. `pg-query-check.mjs` is a read-only equivalence/plan check using PG17 SERIALIZE TEXT to include output conversion.

The task PG is stopped and its port released; the named synthetic data volume and six backups are preserved. See `PG-PHYSICAL-RESULTS.md` and `pg-01/` in the parent output directory. Full application gates, authenticated business journeys, real replay/permissions/month-lock tests and deployment remain unperformed; the source representation is not integrated into the application.

`pg-request-micro.mjs` subsequently sampled16 bounded read-only query shapes (20 alternating pairs each) on the retained synthetic PG. Current-page batch hydration helps dense rows, while full-source reconstruction/search still regresses and sparse rows show little benefit. It is a client/SQL shape microbenchmark, not actual API p95. The PG has been stopped again. See `REFERENCE-QUERY-IMPACT.md` and `query-impact/` for current-code path evidence, measured percentiles and the narrowly recommended next step.
