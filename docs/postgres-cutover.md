# PostgreSQL production cutover

This runbook applies only after the PostgreSQL runtime migration, PostgreSQL test suite, and staging rehearsal have all passed. The cutover is a maintenance-window operation; do not run it while the SQLite-backed backend is accepting writes.

## Preconditions

- Record the deployed revision and keep the old backend image available.
- Set `COGENTIA_DEPLOYMENT_ID=cogentia`, the dedicated `cogentia-local` or `cogentia-staging` Compose project name, and a strong `POSTGRES_PASSWORD`. Compose clears ambient variables before passing the deployment file to the backend as discrete `PGPASSWORD` alongside `PGHOST`, `PGPORT`, `PGUSER`, and `PGDATABASE`, so reserved URL characters do not require manual encoding. The deployment file and cutover workflow deliberately do not use `DATABASE_URL`; do not put credentials in shell history or source control.
- Container backup and restore always address the Compose-initialized `POSTGRES_USER`/`POSTGRES_DB`. If the deployment env also defines `PGUSER`/`PGDATABASE`, keep them identical; the operation scripts reject a mismatch before invoking `pg_dump`, `psql`, or `pg_restore`.
- Confirm enough host space for the SQLite safety copy, the PostgreSQL volume, and a `pg_dump -Fc` archive.
- Confirm the source has no non-empty `-wal` sidecar after the backend has stopped. A remaining `-shm` file is a reason to recheck that all writers are stopped, but the migration's decisive safety gate is that the WAL is absent or zero bytes after `PRAGMA wal_checkpoint(TRUNCATE)`.
- Run the complete backend and frontend acceptance commands from `AGENTS.md`. After resolving the deployment env as shown below, validate `scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml config`.

## Cutover

Normal `staging-up.sh` is intentionally blocked while the exact SQLite volume owned by the selected Cogentia Compose project exists and `COGENTIA_SQLITE_CUTOVER_DONE=true` is absent. The preflight does not enumerate unrelated projects' SQL volumes. The required Cogentia identity marker and project namespace prevent selecting another project's environment; do not change the project name to hide an old volume. Use the maintenance commands below to start PostgreSQL alone, complete migration and verification, then set the flag in the deployment env immediately before starting the PostgreSQL-backed backend.

1. Put the application into maintenance mode and stop all inbound writes. Stop the old backend cleanly and verify that no backend container or process remains.
2. Preserve the SQLite rollback point. Copy the stopped, verified SQLite database file to a timestamped, read-only location outside the deployment directory. Also retain the old `sqlite-data` Docker volume. Never modify the source copy used below.
3. Start only the PostgreSQL service and wait for its health check:

   ```bash
   export COGENTIA_DEPLOY_ENV=/absolute/path/to/deploy.env
   . scripts/resolve-deploy-env.sh
   scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml up -d postgres
   scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml ps postgres
   ```

4. Before either dry-run or import, verify the copied SQLite source has no non-empty `-wal` side file. Stop every source writer and run `PRAGMA wal_checkpoint(TRUNCATE)` before copying (or normally close the application and then copy all files). The migration script refuses a non-empty WAL because immutable reads would otherwise ignore recent committed rows or tables.

5. Run PostgreSQL migrations, but do not seed. The target's application tables must all exist and all be empty. Migrations may create additive unique indexes on this empty schema; the cutover script removes the twelve legacy-tolerant integrity indexes inside its import transaction, imports the rows, then reruns the same duplicate-aware policy. A clean scope regains its unique index; a legacy duplicate scope is preserved, receives a non-unique lookup index, and emits a warning for later manual cleanup.
6. Count the immutable SQLite source without writing either database:

   ```bash
   NODE_OPTIONS=--disable-warning=ExperimentalWarning \
     node scripts/migrate-sqlite-to-postgres.mjs \
     --source /absolute/path/to/staging-cutover.sqlite --dry-run
   ```

7. Migrate in one PostgreSQL transaction. Export `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, and `PGDATABASE` from the same resolved deployment env and Compose PostgreSQL identity used in step 3; do not set a separate `DATABASE_URL`. The migration script requires all five discrete values and ignores URL-style connection configuration, so the import target and backend runtime target cannot diverge. `--confirm` refuses a missing schema or any non-empty target table and rolls back on the first error. Review any duplicate-data warnings; they are an intentional degraded-index outcome, not a failed import:

   ```bash
   PGHOST=127.0.0.1 PGPORT=5432 PGUSER='…' PGPASSWORD='…' PGDATABASE='…' \
     NODE_OPTIONS=--disable-warning=ExperimentalWarning \
     node scripts/migrate-sqlite-to-postgres.mjs \
     --source /absolute/path/to/staging-cutover.sqlite --confirm
   ```

8. Save the printed per-table SQLite/PostgreSQL comparison. Every row must show `OK`; independently spot-check users, roles, product counts, JSON fields, audit-log ordering, and sensitive-field authorization. For the authenticated product-read smoke, select an enabled subject with the maintained helper below, then log in as that account and call `GET /api/products`. Do not replace the helper with an ad-hoc JSONB operator against `roles.permissions_json`: that legacy-compatible column is `TEXT`, and the helper deliberately casts it at the operator boundary.

   ```bash
   PGHOST=127.0.0.1 PGPORT=5432 PGUSER='…' PGPASSWORD='…' PGDATABASE='…' \
     node backend/scripts/select-cutover-smoke-user.mjs --permission product.view
   ```
9. Let Compose inject the backend's discrete `PG*` parameters from that same resolved env, remove `DB_PATH` and any stale `DATABASE_URL` from the deployment environment, and set `COGENTIA_SQLITE_CUTOVER_DONE=true` only now that the import and independent row checks succeeded. Start the PostgreSQL backend and verify health, login/RBAC, product reads, one reversible staging write, audit records, and settlement-month lock behavior. The preflight warning will continue to identify the retained SQLite rollback volume until it is deliberately removed after the retention window.
10. Re-enable traffic. Immediately create and verify a PostgreSQL archive:

   ```bash
   bash scripts/backup-postgres.sh
   ```

11. Keep the SQLite safety file, the old image, and the legacy `sqlite-data` volume read-only for the agreed rollback-retention period. They are rollback points, not live databases or deletion archives.

## Rollback

If validation fails, stop traffic and the PostgreSQL backend before any further writes. Save a diagnostic PostgreSQL dump, stop the PostgreSQL deployment, restore the previous backend image and its unchanged SQLite volume/environment, then re-enable traffic only after the old health and login checks pass. Do not attempt to merge PostgreSQL writes back into SQLite during the incident; reconcile any writes made after cutover as a separate, reviewed data-recovery operation.

If the recovery action is instead restoring a PostgreSQL archive, stop only `backend`; keep the `postgres` service running with the intended `postgres-data` volume attached. Never run the Compose `down` action before `restore-postgres.sh`. The restore script verifies that PostgreSQL is running and ready and that backend is stopped before prompting for confirmation. After confirmation it first creates and validates a fresh custom-format rollback archive of the current target database; failure at this step leaves the database untouched. Only then does it terminate other target-database sessions, drop and recreate the entire `public` schema, and run `pg_restore --single-transaction --exit-on-error`; objects or data introduced after the selected backup therefore cannot survive into the restored state. A restore failure rolls back every archive-created object, leaving the already-reset `public` schema empty rather than partially restored and retaining the fresh rollback archive path in the output. Keep backend stopped, replace or repair the incoming archive, or restore that rollback archive.

After the rollback window closes, require an explicit operations approval before removing the old SQLite volume or safety copy.
