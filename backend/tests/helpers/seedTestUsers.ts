import { createTestPasswordHasher } from './testPasswordHashes.js';
import { roles } from '../../src/data/seed.js';
import type { StagingDatabase } from '../../src/db/connection.js';
import { measureTestPhase } from './testTiming.js';
const testPasswordHash = createTestPasswordHasher();

function json(value: unknown) {
    return JSON.stringify(value);
}
export const defaultTestUsers = [
    { id: 'U-ADMIN-01', loginAccount: 'junyu', legacyEmail: 'admin@example.com', name: '王钧宇', password: 'Admin123321', roleId: 'system_admin', passwordResetRequired: false },
    { id: 'U-PM-01', loginAccount: 'caiyan', legacyEmail: 'product@example.com', name: '蔡燕', password: 'Demo123!', roleId: 'product_manager', passwordResetRequired: true },
    { id: 'U-ECM-01', loginAccount: 'chenjunquan', legacyEmail: 'ecommerce@example.com', name: '陈君权', password: 'Demo123!', roleId: 'ecommerce_manager', passwordResetRequired: true },
    { id: 'U-SALES-01', loginAccount: 'chenbinghong', legacyEmail: 'sales@example.com', name: '陈秉宏', password: 'Demo123!', roleId: 'sales', passwordResetRequired: true },
    { id: 'U-SA-01', loginAccount: 'wangjiaojiao', legacyEmail: 'assistant@example.com', name: '王娇娇', password: 'Demo123!', roleId: 'sales_assistant', passwordResetRequired: true },
    { id: 'U-MKT-01', loginAccount: 'huangshimin', legacyEmail: 'marketing@example.com', name: '黄诗敏', password: 'Demo123!', roleId: 'marketing_manager', passwordResetRequired: true },
    { id: 'U-SCM-01', loginAccount: 'liuxiaoyang', legacyEmail: 'supply@example.com', name: '刘晓阳', password: 'Demo123!', roleId: 'supply_chain', passwordResetRequired: true },
    { id: 'U-SCM-02', loginAccount: 'lizizhao', legacyEmail: 'lizizhao@example.com', name: '李子钊', password: 'Demo123!', roleId: 'supply_chain', passwordResetRequired: true },
    { id: 'U-SUP-01', loginAccount: 'liangpan', legacyEmail: 'supervisor@example.com', name: '梁潘', password: 'Demo123!', roleId: 'supervisor', passwordResetRequired: true },
    { id: 'U-FIN-01', loginAccount: 'tina', legacyEmail: 'finance@example.com', name: 'Tina', password: 'Demo123!', roleId: 'finance', passwordResetRequired: true }
] as const;
export async function seedDefaultTestUsers(db: StagingDatabase) {
    return measureTestPhase('test-users.prepare', async () => {
        const insertRole = db.database.prepare(`INSERT INTO roles (id, label, name, permissions_json, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT (id) DO NOTHING`);
        const insertPermissions = db.database.prepare(`INSERT INTO permissions (id, description)
         SELECT unnest(?::text[]), NULL ON CONFLICT (id) DO NOTHING`);
        const upsertUser = db.database.prepare(`INSERT INTO users (id, email, name, role_id, password_hash, status, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(id) DO UPDATE SET
           email = excluded.email,
           name = excluded.name,
           role_id = excluded.role_id,
           password_hash = excluded.password_hash,
           status = excluded.status,
           data_json = excluded.data_json,
           updated_at = CURRENT_TIMESTAMP`);
        const rolesById = new Map(roles.map((role) => [role.id, role]));
        for (const role of roles) {
            await insertRole.run(role.id, role.label, role.name, json(role.permissions), json(role));
        }
        // Keep each database independent; only deduplicate identical inserts
        // within this invocation. Existing permission descriptions stay intact.
        await insertPermissions.run([...new Set(roles.flatMap(role => role.permissions))]);
        for (const user of defaultTestUsers) {
            const role = rolesById.get(user.roleId);
            if (!role) {
                throw new Error(`Missing test role ${user.roleId}`);
            }
            await upsertUser.run(user.id, user.loginAccount, user.name, role.id, testPasswordHash(user), '启用', json({
                id: user.id,
                loginAccount: user.loginAccount,
                email: user.loginAccount,
                legacyEmail: user.legacyEmail,
                name: user.name,
                roleId: role.id,
                role: role.label,
                roleLabel: role.label,
                roleCode: role.code,
                tokenVersion: 0,
                passwordResetRequired: user.passwordResetRequired,
                status: '启用'
            }));
        }
    });
}
