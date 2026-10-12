import { hashPassword } from '../../src/auth/password.js';
import { measureTestPhaseSync } from './testTiming.js';

/** Test-only immutable hashes; users and database state are never cached. */
export function createTestPasswordHasher() {
    const hashes = new Map<string, { password: string; hash: string }>();
    return (user: { id: string; password: string }) => {
        const cached = hashes.get(user.id);
        if (cached?.password === user.password) return cached.hash;
        const hash = measureTestPhaseSync('test-users.hash', () => hashPassword(user.password));
        hashes.set(user.id, { password: user.password, hash });
        return hash;
    };
}
