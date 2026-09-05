import type { QueryResultRow } from 'pg';
import type { PostgresExecutor, StagingDatabase } from '../connection.js';

export type TableViewScope = 'personal' | 'role' | 'system';

export interface StoredTableView {
  viewId: string;
  tableKey: string;
  scope: TableViewScope;
  ownerId: string;
  name: string;
  layout: Record<string, unknown>;
  filters: Record<string, unknown>;
  version: number;
  isDefault: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TableViewRepository {
  listAvailable(userId: string, roleIds: readonly string[], tableKey: string): Promise<StoredTableView[]>;
  findById(viewId: string, executor?: PostgresExecutor): Promise<StoredTableView | undefined>;
  insert(view: StoredTableView, executor?: PostgresExecutor): Promise<void>;
  update(view: StoredTableView, expectedVersion: number, executor?: PostgresExecutor): Promise<boolean>;
  delete(viewId: string, expectedVersion: number, executor?: PostgresExecutor): Promise<boolean>;
  clearScopeDefault(tableKey: string, scope: TableViewScope, ownerId: string, exceptViewId: string, executor?: PostgresExecutor): Promise<void>;
  getPersonalDefault(userId: string, tableKey: string): Promise<{ viewId: string; kind: 'saved' | 'built-in' } | null>;
  hasLegacyPersonalPreference(userId: string, tableKey: string): Promise<boolean>;
  setPersonalDefault(userId: string, tableKey: string, viewId: string, executor?: PostgresExecutor): Promise<void>;
  setCodeDefault(userId: string, tableKey: string, viewId: string, executor?: PostgresExecutor): Promise<void>;
  clearPersonalDefault(userId: string, tableKey: string, executor?: PostgresExecutor): Promise<void>;
  clearPersonalDefaultIfView(userId: string, tableKey: string, viewId: string, executor?: PostgresExecutor): Promise<void>;
  roleExists(roleId: string, executor?: PostgresExecutor): Promise<boolean>;
  transaction<Result>(work: (executor: PostgresExecutor) => Promise<Result>): Promise<Result>;
}

interface TableViewRow extends QueryResultRow {
  view_id: string;
  table_key: string;
  scope: TableViewScope;
  owner_id: string;
  name: string;
  layout_json: string | Record<string, unknown>;
  filters_json: string | Record<string, unknown>;
  version: number;
  is_default: boolean;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

function record(value: TableViewRow['layout_json']): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function mapRow(row: TableViewRow): StoredTableView {
  return {
    viewId: row.view_id,
    tableKey: row.table_key,
    scope: row.scope,
    ownerId: row.owner_id,
    name: row.name,
    layout: record(row.layout_json),
    filters: record(row.filters_json),
    version: Number(row.version),
    isDefault: Boolean(row.is_default),
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

const selectColumns = `view_id, table_key, scope, owner_id, name, layout_json, filters_json,
  version, is_default, created_by, updated_by, created_at, updated_at`;

export function createTableViewRepository(database: StagingDatabase): TableViewRepository {
  const query = <Row extends QueryResultRow>(executor: PostgresExecutor, sql: string, values: readonly unknown[] = []) => executor.query<Row>(sql, values);
  return {
    async listAvailable(userId, roleIds, tableKey) {
      const result = await database.query<TableViewRow>(
        `SELECT ${selectColumns}
           FROM table_views
          WHERE table_key = $1
            AND (scope = 'system' OR (scope = 'personal' AND owner_id = $2) OR (scope = 'role' AND owner_id = ANY($3::text[])))
          ORDER BY CASE scope WHEN 'personal' THEN 0 WHEN 'role' THEN 1 ELSE 2 END, lower(name), view_id`,
        [tableKey, userId, [...roleIds]]
      );
      return result.rows.map(mapRow);
    },
    async findById(viewId, executor = database) {
      const result = await query<TableViewRow>(executor, `SELECT ${selectColumns} FROM table_views WHERE view_id = $1`, [viewId]);
      return result.rows[0] ? mapRow(result.rows[0]) : undefined;
    },
    async insert(view, executor = database) {
      await query(executor, `INSERT INTO table_views
        (view_id, table_key, scope, owner_id, name, layout_json, filters_json, version, is_default, created_by, updated_by, created_at, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12,$13)`,
      [view.viewId, view.tableKey, view.scope, view.ownerId, view.name, JSON.stringify(view.layout), JSON.stringify(view.filters), view.version, view.isDefault, view.createdBy, view.updatedBy, view.createdAt, view.updatedAt]);
    },
    async update(view, expectedVersion, executor = database) {
      const result = await query(executor, `UPDATE table_views SET name=$1, layout_json=$2::jsonb, filters_json=$3::jsonb,
        is_default=$4, updated_by=$5, updated_at=$6, version=version+1
        WHERE view_id=$7 AND version=$8`,
      [view.name, JSON.stringify(view.layout), JSON.stringify(view.filters), view.isDefault, view.updatedBy, view.updatedAt, view.viewId, expectedVersion]);
      return (result.rowCount ?? 0) === 1;
    },
    async delete(viewId, expectedVersion, executor = database) {
      const result = await query(executor, 'DELETE FROM table_views WHERE view_id=$1 AND version=$2', [viewId, expectedVersion]);
      return (result.rowCount ?? 0) === 1;
    },
    async clearScopeDefault(tableKey, scope, ownerId, exceptViewId, executor = database) {
      await query(executor, `UPDATE table_views SET is_default=FALSE
        WHERE table_key=$1 AND scope=$2 AND owner_id=$3 AND view_id<>$4 AND is_default=TRUE`, [tableKey, scope, ownerId, exceptViewId]);
    },
    async getPersonalDefault(userId, tableKey) {
      const result = await database.query<{ view_id: string | null; code_view_id: string | null }>('SELECT view_id, code_view_id FROM table_view_personal_defaults WHERE user_id=$1 AND table_key=$2', [userId, tableKey]);
      const row = result.rows[0];
      if (row?.view_id) return { viewId: row.view_id, kind: 'saved' };
      if (row?.code_view_id) return { viewId: row.code_view_id, kind: 'built-in' };
      return null;
    },
    async hasLegacyPersonalPreference(userId, tableKey) {
      const result = await database.query<{ present: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM table_preferences WHERE scope='personal' AND user_id=$1 AND table_key=$2) AS present`,
        [userId, tableKey]
      );
      return Boolean(result.rows[0]?.present);
    },
    async setPersonalDefault(userId, tableKey, viewId, executor = database) {
      await query(executor, `INSERT INTO table_view_personal_defaults(user_id, table_key, view_id, code_view_id)
        VALUES($1,$2,$3,NULL) ON CONFLICT(user_id, table_key) DO UPDATE SET view_id=excluded.view_id, code_view_id=NULL, updated_at=CURRENT_TIMESTAMP`, [userId, tableKey, viewId]);
    },
    async setCodeDefault(userId, tableKey, viewId, executor = database) {
      await query(executor, `INSERT INTO table_view_personal_defaults(user_id, table_key, view_id, code_view_id)
        VALUES($1,$2,NULL,$3) ON CONFLICT(user_id, table_key) DO UPDATE SET view_id=NULL, code_view_id=excluded.code_view_id, updated_at=CURRENT_TIMESTAMP`, [userId, tableKey, viewId]);
    },
    async clearPersonalDefault(userId, tableKey, executor = database) {
      await query(executor, 'DELETE FROM table_view_personal_defaults WHERE user_id=$1 AND table_key=$2', [userId, tableKey]);
    },
    async clearPersonalDefaultIfView(userId, tableKey, viewId, executor = database) {
      await query(executor, 'DELETE FROM table_view_personal_defaults WHERE user_id=$1 AND table_key=$2 AND view_id=$3', [userId, tableKey, viewId]);
    },
    async roleExists(roleId, executor = database) {
      const result = await query<{ present: boolean }>(executor, 'SELECT EXISTS(SELECT 1 FROM roles WHERE id=$1) AS present', [roleId]);
      return Boolean(result.rows[0]?.present);
    },
    transaction: (work) => database.transaction(work)
  };
}
