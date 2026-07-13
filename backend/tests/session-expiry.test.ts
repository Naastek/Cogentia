import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from './helpers/request.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { signAuthToken, verifyAuthToken, type AuthTokenClaims } from '../src/auth/token.js';
import { loadConfig } from '../src/config.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
type TestApp = Awaited<ReturnType<typeof createApp>>;
type TestResponse = Awaited<ReturnType<Awaited<ReturnType<typeof request>>['get']>>;
function renewedAuthToken(response: TestResponse) {
    const header = response.headers['x-renewed-auth-token'];
    expect(typeof header).toBe('string');
    return header as string;
}
function expectNoRenewedAuthToken(response: TestResponse) {
    expect(response.headers['x-renewed-auth-token']).toBeUndefined();
}
function tokenClaims(token: string) {
    const claims = verifyAuthToken(token, loadConfig().authSecret);
    expect(claims).toBeDefined();
    return claims as AuthTokenClaims;
}
async function createTestApp() {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-session-expiry-'));
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')) });
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    return {
        app,
        cleanup: async () => {
            await app.locals.stagingDatabase?.close();
            rmSync(dir, { recursive: true, force: true });
        }
    };
}
async function login(app: TestApp, loginAccount = 'junyu', password = 'Admin123321') {
    const response = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
    return response.body.data.token as string;
}
async function activateSeedUser(app: TestApp, loginAccount: string, nextPassword: string) {
    const session = await login(app, loginAccount, 'Demo123!');
    await request(app)
        .post('/api/auth/password')
        .set('Authorization', `Bearer ${session}`)
        .send({ currentPassword: 'Demo123!', newPassword: nextPassword })
        .expect(200);
}
describe('sliding auth sessions', () => {
    afterEach(() => {
        vi.useRealTimers();
    });
    it('uses 90 minutes as the default auth token TTL', () => {
        const config = loadConfig();
        expect(config.authTokenTtlSeconds).toBe(5400);
    });
    it('rejects expired tokens without issuing a renewed token', async () => {
        const { app, cleanup } = await createTestApp();
        try {
            const validToken = await login(app);
            const claims = tokenClaims(validToken);
            const expiredToken = signAuthToken({
                sub: claims.sub,
                roleId: claims.roleId,
                tokenVersion: claims.tokenVersion,
                jti: claims.jti
            }, loadConfig().authSecret, -60);
            const response = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expiredToken}`).expect(401);
            expect(response.body.error.code).toBe('UNAUTHENTICATED');
            expectNoRenewedAuthToken(response);
        }
        finally {
            await cleanup();
        }
    });
    it('renews valid tokens and preserves the session identity claims', async () => {
        const { app, cleanup } = await createTestApp();
        try {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(new Date('2026-07-09T00:00:00Z'));
            const token = await login(app);
            const originalClaims = tokenClaims(token);
            vi.setSystemTime(new Date('2026-07-09T00:05:00Z'));
            const response = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
            const renewedClaims = tokenClaims(renewedAuthToken(response));
            expect(renewedClaims.exp).toBeGreaterThan(originalClaims.exp);
            expect(renewedClaims.jti).toBe(originalClaims.jti);
            expect(renewedClaims.tokenVersion).toBe(originalClaims.tokenVersion);
            expect(renewedClaims.sub).toBe(originalClaims.sub);
            expect(renewedClaims.roleId).toBe(originalClaims.roleId);
        }
        finally {
            await cleanup();
        }
    });
    it('revokes every token with the logged-out jti, including renewed tokens, without issuing another renewal', async () => {
        const { app, cleanup } = await createTestApp();
        try {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(new Date('2026-07-09T01:00:00Z'));
            const token = await login(app);
            vi.setSystemTime(new Date('2026-07-09T01:05:00Z'));
            const renewedResponse = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
            const renewedToken = renewedAuthToken(renewedResponse);
            expect(tokenClaims(renewedToken).jti).toBe(tokenClaims(token).jti);
            const logoutResponse = await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${token}`).send({}).expect(200);
            expectNoRenewedAuthToken(logoutResponse);
            const oldTokenResponse = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
            expect(oldTokenResponse.body.error.code).toBe('UNAUTHENTICATED');
            expectNoRenewedAuthToken(oldTokenResponse);
            const renewedTokenResponse = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${renewedToken}`).expect(401);
            expect(renewedTokenResponse.body.error.code).toBe('UNAUTHENTICATED');
            expectNoRenewedAuthToken(renewedTokenResponse);
        }
        finally {
            await cleanup();
        }
    });
    it('does not renew logout responses with a trailing slash', async () => {
        const { app, cleanup } = await createTestApp();
        try {
            const token = await login(app);
            const logoutResponse = await request(app).post('/api/auth/logout/').set('Authorization', `Bearer ${token}`).send({}).expect(200);
            expectNoRenewedAuthToken(logoutResponse);
        }
        finally {
            await cleanup();
        }
    });
    it('does not renew authenticated business failure responses', async () => {
        const { app, cleanup } = await createTestApp();
        try {
            const token = await login(app);
            const passwordResponse = await request(app)
                .post('/api/auth/password')
                .set('Authorization', `Bearer ${token}`)
                .send({ currentPassword: 'wrong-current-password', newPassword: 'AdminNext123!' })
                .expect(401);
            expect(passwordResponse.body.error.code).toBe('INVALID_CURRENT_PASSWORD');
            expectNoRenewedAuthToken(passwordResponse);
            await activateSeedUser(app, 'caiyan', 'ProductSettledNoRenewal123!');
            const productManagerToken = await login(app, 'caiyan', 'ProductSettledNoRenewal123!');
            const forbiddenResponse = await request(app).get('/api/audit-logs').set('Authorization', `Bearer ${productManagerToken}`).expect(403);
            expect(forbiddenResponse.body.error.code).toBe('FORBIDDEN');
            expectNoRenewedAuthToken(forbiddenResponse);
        }
        finally {
            await cleanup();
        }
    });
    it('renews switched-user tokens without changing impersonation claims', async () => {
        const { app, cleanup } = await createTestApp();
        try {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(new Date('2026-07-09T02:00:00Z'));
            await activateSeedUser(app, 'caiyan', 'ProductSettledForRenewal123!');
            const adminToken = await login(app);
            const switched = await request(app)
                .post('/api/auth/switch-user')
                .set('Authorization', `Bearer ${adminToken}`)
                .send({ userId: 'U-PM-01' })
                .expect(200);
            const switchedToken = switched.body.data.token as string;
            const originalClaims = tokenClaims(switchedToken);
            vi.setSystemTime(new Date('2026-07-09T02:10:00Z'));
            const response = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${switchedToken}`).expect(200);
            const renewedClaims = tokenClaims(renewedAuthToken(response));
            expect(renewedClaims.exp).toBeGreaterThan(originalClaims.exp);
            expect(renewedClaims.jti).toBe(originalClaims.jti);
            expect(renewedClaims.tokenVersion).toBe(originalClaims.tokenVersion);
            expect(renewedClaims.actorSub).toBe(originalClaims.actorSub);
            expect(renewedClaims.actorRoleId).toBe(originalClaims.actorRoleId);
            expect(renewedClaims.actorTokenVersion).toBe(originalClaims.actorTokenVersion);
            expect(renewedClaims.impersonation).toBe(true);
        }
        finally {
            await cleanup();
        }
    });
});
