import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export interface AuthTokenClaims {
  sub: string;
  roleId: string;
  tokenVersion: number;
  actorSub?: string;
  actorRoleId?: string;
  actorTokenVersion?: number;
  impersonation?: true;
  jti: string;
  exp: number;
}

function encode(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function decode<T>(value: string): T | undefined {
  try {
    return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as T;
  } catch {
    return undefined;
  }
}

function signPayload(payload: string, secret: string) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function signAuthToken(claims: Omit<AuthTokenClaims, 'exp' | 'jti'> & { jti?: string }, secret: string, ttlSeconds: number) {
  const payload = encode({
    ...claims,
    jti: claims.jti || randomUUID(),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  } satisfies AuthTokenClaims);
  return `${payload}.${signPayload(payload, secret)}`;
}

export function renewAuthToken(claims: AuthTokenClaims, ttlSeconds: number, secret: string) {
  const payload = encode({
    ...claims,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  } satisfies AuthTokenClaims);
  return `${payload}.${signPayload(payload, secret)}`;
}

export function verifyAuthToken(token: string | undefined, secret: string): AuthTokenClaims | undefined {
  if (!token) {
    return undefined;
  }

  const [payload, signature] = token.split('.');
  if (!payload || !signature) {
    return undefined;
  }

  const expected = Buffer.from(signPayload(payload, secret), 'base64url');
  const actual = Buffer.from(signature, 'base64url');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return undefined;
  }

  const claims = decode<AuthTokenClaims>(payload);
  if (
    !claims?.sub ||
    !claims.roleId ||
    !claims.jti ||
    typeof claims.tokenVersion !== 'number' ||
    (claims.actorSub && (!claims.actorRoleId || typeof claims.actorTokenVersion !== 'number')) ||
    (claims.impersonation !== undefined && claims.impersonation !== true) ||
    !claims.exp ||
    claims.exp < Math.floor(Date.now() / 1000)
  ) {
    return undefined;
  }

  return claims;
}

export function readBearerToken(authHeader: string | undefined) {
  const match = authHeader?.match(/^Bearer\s+(.+)$/i);
  return match?.[1];
}
