import { pathToFileURL } from 'node:url';
import { canonicalPermissions, roles, type RoleRecord } from '../data/seed.js';
import { loadConfig } from '../config.js';
import { openStagingDatabase, type PostgresExecutor, type StagingDatabase } from './connection.js';
import { runMigrations } from './migrate.js';

async function seedRolesAndPermissions(db: PostgresExecutor, seedRoles: RoleRecord[]) {
  for (const role of seedRoles) {
    await db.query(
      `INSERT INTO roles (id, label, name, permissions_json, data_json, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, CURRENT_TIMESTAMP)
       ON CONFLICT DO NOTHING`,
      [role.id, role.label, role.name, JSON.stringify(role.permissions), JSON.stringify(role)]
    );
  }
  for (const permission of canonicalPermissions) {
    await db.query('INSERT INTO permissions (id, description) VALUES ($1, $2) ON CONFLICT DO NOTHING', [permission, null]);
  }
}

const seedWarehouses = [
  { id: 'WH-AH-CZ', name: '安徽滁州润佳', status: '启用', region: '安徽滁州', type: '履约仓' },
  { id: 'WH-HN-CZ', name: '湖南郴州景发', status: '启用', region: '湖南郴州', type: '履约仓' }
] as const;

async function seedWarehouseMasterData(db: PostgresExecutor) {
  for (const warehouse of seedWarehouses) {
    await db.query(
      `INSERT INTO warehouses (id, name, status, data_json, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, CURRENT_TIMESTAMP)
       ON CONFLICT DO NOTHING`,
      [warehouse.id, warehouse.name, warehouse.status, JSON.stringify(warehouse)]
    );
  }
}

export async function seedStagingDatabase(db: StagingDatabase) {
  await db.transaction(async (transaction) => {
    // Serialize startup seeders so the empty-table decision and inserts remain one atomic decision.
    await transaction.query("SELECT pg_advisory_xact_lock(hashtext('cogentia-foundation-seed'))");
    // Canonical foundation rows are additive on every startup. ON CONFLICT keeps
    // imported/customized rows untouched while allowing newly introduced entries
    // to reach databases whose initialization marker is already present.
    await seedRolesAndPermissions(transaction, roles);
    await seedWarehouseMasterData(transaction);
    await transaction.query(
      `INSERT INTO app_metadata (key, value, updated_at) VALUES ('staging_seed_initialized', 'true', CURRENT_TIMESTAMP)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`
    );
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const database = openStagingDatabase(loadConfig().databaseUrl);
  try {
    await runMigrations(database);
    await seedStagingDatabase(database);
    console.info('PostgreSQL seed completed.');
  } finally {
    await database.close();
  }
}
