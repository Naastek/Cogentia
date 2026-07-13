import type { NextFunction, Request, Response } from 'express';
import type { UserRepository } from '../db/types.js';
import { readBearerToken, renewAuthToken, verifyAuthToken } from '../auth/token.js';
import { withEffectivePermissions } from '../auth/pagePermissionMap.js';
import { runWithAuditContext } from '../audit/requestAuditContext.js';
import { loadConfig } from '../config.js';

const renewedAuthTokenHeader = 'x-renewed-auth-token';
const renewalExcludedPaths = new Set(['/api/auth/login', '/api/auth/logout', '/api/auth/password', '/api/auth/switch-user', '/api/auth/exit-switch']);

function normalizeRenewalPath(path: string) {
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

function shouldRenewAuthToken(request: Request) {
  return !renewalExcludedPaths.has(normalizeRenewalPath(request.path));
}

function renewAuthTokenBeforeHeaders(response: Response, createToken: () => string) {
  const originalWriteHead = response.writeHead;
  response.writeHead = function writeHead(this: Response, ...args: Parameters<Response['writeHead']>) {
    const statusCode = typeof args[0] === 'number' ? args[0] : this.statusCode;
    if (statusCode < 400 && !this.headersSent && !this.hasHeader(renewedAuthTokenHeader)) {
      this.setHeader(renewedAuthTokenHeader, createToken());
    }
    return originalWriteHead.apply(this, args);
  } as Response['writeHead'];
}

export function requestContext(users: UserRepository, authSecret: string, revokedTokenIds = new Set<string>(), authTokenTtlSeconds = loadConfig().authTokenTtlSeconds) {
  return (request: Request, response: Response, next: NextFunction) => {
    void runWithAuditContext({ ip: request.ip, userAgent: request.get('user-agent') }, async () => {
      try {
      const claims = verifyAuthToken(readBearerToken(request.header('authorization')), authSecret);
      const user = claims && !revokedTokenIds.has(claims.jti) ? await users.getUserById(claims.sub) : undefined;
      const actorUser = claims?.actorSub ? await users.getUserById(claims.actorSub) : undefined;
      const authenticatedActor =
        actorUser && actorUser.status === '启用' && actorUser.roleStatus === '启用' && actorUser.tokenVersion === claims?.actorTokenVersion
          ? actorUser
          : undefined;
      const actorValid = !claims?.actorSub || Boolean(authenticatedActor);
      const authenticatedUser =
        actorValid && user && user.status === '启用' && user.roleStatus === '启用' && user.tokenVersion === claims?.tokenVersion ? user : undefined;
      const effectiveActor = authenticatedUser && authenticatedActor ? withEffectivePermissions(authenticatedActor) : undefined;
      const effectiveUser = authenticatedUser ? withEffectivePermissions(authenticatedUser) : undefined;
      response.locals.requestId = request.header('x-request-id') ?? `req-${Date.now()}`;
      response.locals.authClaims = authenticatedUser ? claims : undefined;
      response.locals.actorUser = effectiveActor;
      response.locals.user = effectiveUser;
      if (authenticatedUser && claims && shouldRenewAuthToken(request)) {
        renewAuthTokenBeforeHeaders(response, () => renewAuthToken(claims, authTokenTtlSeconds, authSecret));
      }
      const operator = effectiveActor ?? effectiveUser;
      if (operator) {
        const context = {
          sessionJti: claims?.jti,
          ip: request.ip,
          userAgent: request.get('user-agent'),
          operator: {
            id: operator.id,
            name: operator.name,
            loginAccount: operator.loginAccount,
            ...(effectiveActor && effectiveUser && effectiveActor.id !== effectiveUser.id
              ? { actorId: effectiveActor.id, actorName: effectiveActor.name }
              : {})
          }
        };
        runWithAuditContext(context, next);
        return;
      }
      next();
      } catch (error) {
        next(error);
      }
    });
  };
}
