import { ApiError } from './client';

export interface ApiErrorGuidance {
  message: string;
  actionHint?: string;
}

function detailsObject(details: unknown): Record<string, unknown> | null {
  return typeof details === 'object' && details !== null && !Array.isArray(details) ? (details as Record<string, unknown>) : null;
}

function stringField(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function permissionCode(error: ApiError) {
  const details = detailsObject(error.details);
  return stringField(details?.permission) ?? stringField(details?.requiredPermission) ?? stringField(details?.permissionCode) ?? stringField(error.code);
}

function isPermissionError(error: ApiError) {
  const code = error.code.toUpperCase();
  return error.status === 403 || code.includes('PERMISSION') || code === 'FORBIDDEN' || code === 'ACCESS_DENIED';
}

export function getApiErrorGuidance(error: ApiError): ApiErrorGuidance {
  if (error.code === 'SETTLEMENT_MONTH_LOCKED') {
    return {
      message: '该月份已锁账，不能再写入。如需调整请前往 月结与锁账 页面查看状态',
      actionHint: '前往月结与锁账页面查看锁账状态'
    };
  }

  if (error.status === 401 || error.code === 'UNAUTHORIZED' || error.code === 'UNAUTHENTICATED') {
    return { message: '登录状态已失效，请重新登录' };
  }

  if (isPermissionError(error)) {
    const code = permissionCode(error);
    return {
      message: code ? `当前账号缺少所需权限（${code}），请联系系统管理员开通` : '当前账号缺少所需权限，请联系系统管理员开通'
    };
  }

  if (error.code === 'ROLE_HAS_ASSIGNED_USERS') {
    return { message: '该角色下仍有绑定用户，请先在用户管理转移或停用' };
  }

  return { message: error.message };
}

export function getApiErrorMessage(error: unknown, fallback = '操作失败，请稍后重试。') {
  return error instanceof ApiError ? getApiErrorGuidance(error).message : fallback;
}
