import { describe, expect, it } from 'vitest';
import type { StagingDatabase } from '../../src/db/connection.js';
import { hashPassword, verifyPassword } from '../../src/auth/password.js';
import { createTestPasswordHasher } from './testPasswordHashes.js';
import { roles } from '../../src/data/seed.js';

describe('test user hash preparation', () => {
    it('reuses an immutable real hash for the same fixture identity without weakening authentication', () => {
        const prepare = createTestPasswordHasher();
        const user = { id: 'synthetic-user', password: 'Synthetic-Password-Only!' };
        const first = prepare(user);
        expect(prepare({ ...user })).toBe(first);
        expect(first.startsWith('scrypt$16384$')).toBe(true);
        expect(verifyPassword(user.password, first)).toBe(true);
        expect(verifyPassword('wrong-password', first)).toBe(false);
        expect(verifyPassword(user.password, `${first}-corrupt`)).toBe(false);
    });

    it('isolates identities and module instances even when their fixture passwords are the same', () => {
        const prepare = createTestPasswordHasher();
        const a = { id: 'a', password: 'Synthetic-Same-Password!' };
        const first = prepare(a);
        expect(prepare({ ...a, id: 'b' })).not.toBe(first);
        expect(createTestPasswordHasher()(a)).not.toBe(first);
        // Production hashing remains fresh and independently salted.
        expect(hashPassword(a.password)).not.toBe(hashPassword(a.password));
    });

    it('invalidates a fixture hash when that identity changes password', () => {
        const prepare = createTestPasswordHasher();
        const first = prepare({ id: 'a', password: 'Synthetic-Old-Password!' });
        const changed = prepare({ id: 'a', password: 'Synthetic-New-Password!' });
        expect(changed).not.toBe(first);
        expect(verifyPassword('Synthetic-New-Password!', changed)).toBe(true);
        expect(verifyPassword('Synthetic-Old-Password!', changed)).toBe(false);
        expect(verifyPassword('Synthetic-Old-Password!', first)).toBe(true);
    });
});

describe('test hash negative and isolation cases', () => {
    it('rejects altered cost, algorithm and incomplete hashes while keeping the cached hash intact', () => {
        const prepare = createTestPasswordHasher();
        const user = { id: 'cost-negative', password: 'Synthetic-Cost-Password!' };
        const original = prepare(user);
        const parts = original.split('$');
        for (const cost of ['0', '8192', '16385', '32768', 'NaN', '1048577']) {
            const altered = [parts[0], cost, parts[2], parts[3]].join('$');
            expect(verifyPassword(user.password, altered)).toBe(false);
        }
        for (const invalid of ['', undefined, null, original.replace('scrypt$', 'other$'), parts.slice(0, 3).join('$')]) {
            expect(verifyPassword(user.password, invalid)).toBe(false);
        }
        expect(prepare(user)).toBe(original);
        expect(verifyPassword('Wrong-Synthetic-Password!', original)).toBe(false);
        expect(verifyPassword(user.password, original)).toBe(true);
    });

    it('keeps earlier returned hashes immutable when a caller reuses and mutates a fixture object', () => {
        const prepare = createTestPasswordHasher();
        const user = { id: 'mutable-fixture', password: 'Synthetic-Before!' };
        const original = prepare(user);
        user.password = 'Synthetic-After!';
        const after = prepare(user);
        expect(verifyPassword('Synthetic-Before!', original)).toBe(true);
        expect(verifyPassword('Synthetic-After!', original)).toBe(false);
        expect(verifyPassword('Synthetic-Before!', after)).toBe(false);
        expect(verifyPassword('Synthetic-After!', after)).toBe(true);
    });

    it('reseeds each database independently and does not carry hashes into a fresh test module', async () => {
        const { vi } = await import('vitest');
        function recordingDatabase() {
            const writes: { sql: string; values: unknown[] }[] = [];
            const db = { database: { prepare: (sql: string) => ({ run: async (...values: unknown[]) => {
                writes.push({ sql, values });
            } }) } } as unknown as StagingDatabase;
            return { db, writes, users: () => writes.filter(row => row.sql.startsWith('INSERT INTO users')) };
        }
        const firstModule = await import('./seedTestUsers.js');
        const first = recordingDatabase();
        const second = recordingDatabase();
        await firstModule.seedDefaultTestUsers(first.db);
        await firstModule.seedDefaultTestUsers(second.db);
        expect(first.users()).toHaveLength(firstModule.defaultTestUsers.length);
        expect(second.writes).toEqual(first.writes);
        const permissionWrites = first.writes.filter(row => row.sql.startsWith('INSERT INTO permissions'));
        expect(permissionWrites).toHaveLength(1);
        expect(permissionWrites[0].values).toEqual([[...new Set(roles.flatMap(role => role.permissions))]]);
        expect(permissionWrites[0].sql).toContain('ON CONFLICT (id) DO NOTHING');
        const original = first.users()[0].values[4] as string;
        first.users()[0].values[4] = 'synthetic-corrupt-persisted-hash';
        expect(second.users()[0].values[4]).toBe(original);
        vi.resetModules();
        const nextModule = await import('./seedTestUsers.js');
        const next = recordingDatabase();
        await nextModule.seedDefaultTestUsers(next.db);
        const nextHash = next.users()[0].values[4] as string;
        expect(nextHash).not.toBe(original);
        expect(verifyPassword(nextModule.defaultTestUsers[0].password, nextHash)).toBe(true);
        expect(verifyPassword('Wrong-Synthetic-Password!', nextHash)).toBe(false);
    });
});
