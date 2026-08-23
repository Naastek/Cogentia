import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function verifiedMaintenanceBackupEnv(directory: string) {
  const backup = join(directory, 'verified-maintenance.dump');
  const pgRestore = join(directory, 'pg_restore');
  writeFileSync(backup, 'PGDMPdeterministic-test-archive');
  writeFileSync(pgRestore, '#!/usr/bin/env bash\nexit 0\n');
  chmodSync(pgRestore, 0o755);
  return {
    VERIFIED_POSTGRES_BACKUP: backup,
    PG_RESTORE_BIN: pgRestore
  };
}
