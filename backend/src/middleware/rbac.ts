import type { NextFunction, Request, Response } from 'express';
import type { AuthenticatedUser } from '../db/types.js';
import { sendError } from '../types.js';

export function requirePermission(permission: string) {
  return (_request: Request, response: Response, next: NextFunction) => {
    const user = response.locals.user as AuthenticatedUser | undefined;
    if (!user) {
      sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
      return;
    }
    if (!user?.permissions.includes(permission)) {
      sendError(response, 403, 'FORBIDDEN', `当前账号没有所需权限：${permission}`);
      return;
    }
    if (user.passwordResetRequired) {
      sendError(response, 403, 'PASSWORD_RESET_REQUIRED', '请先修改初始密码后再访问业务接口。');
      return;
    }
    next();
  };
}

export function requireAnyPermission(permissions: string[]) {
  return (_request: Request, response: Response, next: NextFunction) => {
    const user = response.locals.user as AuthenticatedUser | undefined;
    if (!user) {
      sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
      return;
    }
    if (!permissions.some((permission) => user.permissions.includes(permission))) {
      sendError(response, 403, 'FORBIDDEN', `当前账号没有任一所需权限：${permissions.join(' / ')}`);
      return;
    }
    if (user.passwordResetRequired) {
      sendError(response, 403, 'PASSWORD_RESET_REQUIRED', '请先修改初始密码后再访问业务接口。');
      return;
    }
    next();
  };
}

export function requirePermissionOrRoleIds(permission: string, roleIds: string[]) {
  const allowedRoles = new Set(roleIds);
  return (_request: Request, response: Response, next: NextFunction) => {
    const user = response.locals.user as AuthenticatedUser | undefined;
    if (!user) {
      sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
      return;
    }
    if (!user.permissions.includes(permission) && !allowedRoles.has(user.roleId)) {
      sendError(response, 403, 'FORBIDDEN', `当前账号没有所需权限：${permission}`);
      return;
    }
    if (user.passwordResetRequired) {
      sendError(response, 403, 'PASSWORD_RESET_REQUIRED', '请先修改初始密码后再访问业务接口。');
      return;
    }
    next();
  };
}

export function requireRoleIds(roleIds: string[], forbiddenMessage = '该操作仅允许销售助理或系统管理员执行。') {
  const allowed = new Set(roleIds);
  return (_request: Request, response: Response, next: NextFunction) => {
    const user = response.locals.user as AuthenticatedUser | undefined;
    if (!user) {
      sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
      return;
    }
    if (!allowed.has(user.roleId)) {
      sendError(response, 403, 'ROLE_REQUIRED', forbiddenMessage);
      return;
    }
    next();
  };
}
