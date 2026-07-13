import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { StagingDatabase } from '../db/connection.js';
export interface AuditRequestContext {
    sessionJti?: string | null;
    ip?: string;
    userAgent?: string;
    operator?: {
        id: string;
        name: string;
        loginAccount: string;
        actorId?: string;
        actorName?: string;
    };
}
const auditContext = new AsyncLocalStorage<AuditRequestContext>();
function nowIso() {
    return new Date().toISOString();
}
export function runWithAuditContext<T>(context: AuditRequestContext, work: () => T) {
    return auditContext.run(context, work);
}
export function getAuditContext() {
    return auditContext.getStore();
}
export function updateAuditContext(patch: Partial<AuditRequestContext>) {
    const store = auditContext.getStore();
    if (store) {
        Object.assign(store, patch);
    }
}
export async function insertAuditLog(db: StagingDatabase, operator: string, action: string, target: string, payload: Record<string, unknown>) {
    const context = getAuditContext();
    await db.database
        .prepare(`INSERT INTO audit_logs (id, at, operator, action, target, data_json, session_jti)
       VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(`AUDIT-${randomUUID()}`, nowIso(), operator, action, target, JSON.stringify(payload), context?.sessionJti ?? null);
}
