import type { NextFunction, Request, Response } from 'express';
import type { UserRepository } from '../db/types.js';
import { readBearerToken, verifyAuthToken } from '../auth/token.js';
import { withEffectivePermissions } from '../auth/pagePermissionMap.js';

export function requestContext(users: UserRepository, authSecret: string, revokedTokenIds = new Set<string>()) {
  return (request: Request, response: Response, next: NextFunction) => {
    const claims = verifyAuthToken(readBearerToken(request.header('authorization')), authSecret);
    const user = claims && !revokedTokenIds.has(claims.jti) ? users.getUserById(claims.sub) : undefined;
    const actorUser = claims?.actorSub ? users.getUserById(claims.actorSub) : undefined;
    const authenticatedActor =
      actorUser && actorUser.status === '启用' && actorUser.tokenVersion === claims?.actorTokenVersion ? actorUser : undefined;
    const actorValid = !claims?.actorSub || Boolean(authenticatedActor);
    const authenticatedUser = actorValid && user && user.status === '启用' && user.tokenVersion === claims?.tokenVersion ? user : undefined;
    response.locals.requestId = request.header('x-request-id') ?? `req-${Date.now()}`;
    response.locals.authClaims = authenticatedUser ? claims : undefined;
    response.locals.actorUser = authenticatedUser && authenticatedActor ? withEffectivePermissions(authenticatedActor) : undefined;
    response.locals.user = authenticatedUser ? withEffectivePermissions(authenticatedUser) : undefined;
    next();
  };
}
