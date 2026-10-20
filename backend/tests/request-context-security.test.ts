import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from './helpers/request.js';
import { requestContext } from '../src/middleware/requestContext.js';
import { TokenRevocations } from '../src/auth/boundedTtlMap.js';
import { signAuthToken, verifyAuthToken } from '../src/auth/token.js';
import type { UserRepository } from '../src/db/types.js';

const secret = 'test-only-request-context-secret-at-least-32-characters';
const users = {
  getUserById: async () => ({ id: 'test-user', name: 'Test', loginAccount: 'test-user', status: '启用', roleStatus: '启用', tokenVersion: 0, permissions: [] })
} as unknown as UserRepository;

afterEach(() => vi.restoreAllMocks());

describe('revocation and delayed response renewal', () => {
  it.each([false, true])('does not resurrect a logged-out session after delayed response (past retention: %s)', async (pastRetention) => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const revocations = new TokenRevocations(10, () => now);
    const app = express();
    app.use(requestContext(users, secret, revocations, 60));
    let release!: () => void;
    let entered!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    app.get('/slow', async (_request, response) => {
      entered();
      await waiting;
      response.json({ ok: true });
    });
    const token = signAuthToken({ sub: 'test-user', roleId: 'test', tokenVersion: 0, jti: 'session' }, secret, 60);
    const pending = request(app).get('/slow').set('Authorization', `Bearer ${token}`).then(response => response);
    await started;
    now += 10_000;
    revocations.revoke('session', now + 61_000);
    if (pastRetention) now += 62_000;
    release();
    const response = await pending;
    expect(response.status).toBe(200);
    if (pastRetention) {
      // An already-authorized response may finish, but cannot issue a usable token.
      expect(verifyAuthToken(response.headers['x-renewed-auth-token'], secret)).toBeUndefined();
    } else {
      expect(response.headers['x-renewed-auth-token']).toBeUndefined();
    }
  });
});
