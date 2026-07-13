#!/usr/bin/env node

import { Client } from 'pg';

const permissionFlag = process.argv.indexOf('--permission');
const permission = permissionFlag >= 0 ? process.argv[permissionFlag + 1] : 'product.view';

if (!permission || (permissionFlag >= 0 && permission.startsWith('--'))) {
  console.error('Usage: select-cutover-smoke-user.mjs [--permission <permission>]');
  process.exit(2);
}

const client = new Client(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : undefined);

try {
  await client.connect();
  const result = await client.query(
    `SELECT users.id, users.role_id,
            COALESCE((users.data_json ->> 'tokenVersion')::integer, 0) AS token_version
       FROM users
       JOIN roles ON roles.id = users.role_id
      WHERE users.status = '启用'
        AND COALESCE(roles.data_json ->> 'status', '启用') = '启用'
        -- permissions_json intentionally remains legacy-compatible TEXT; cast only at the SQL operator boundary.
        AND roles.permissions_json::jsonb ? $1
      ORDER BY CASE WHEN users.role_id = 'system_admin' THEN 0 ELSE 1 END, users.id
      LIMIT 1`,
    [permission]
  );
  const user = result.rows[0];
  if (!user) {
    throw new Error(`No enabled user has permission: ${permission}`);
  }
  console.log(JSON.stringify({ userId: user.id, roleId: user.role_id, tokenVersion: Number(user.token_version) }));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
