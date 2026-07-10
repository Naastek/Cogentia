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
  return ['FORBIDDEN', 'ACCESS_DENIED', 'PERMISSION_DENIED', 'MISSING_PERMISSION', 'INSUFFICIENT_PERMISSION'].includes(code);
}

export function getApiErrorGuidance(error: ApiError): ApiErrorGuidance {
  if (error.code === 'LOGIN_RATE_LIMITED') {
    return { message: '登录失败次数过多，请稍后再试。' };
  }

  if (error.code === 'INVALID_CREDENTIALS') {
    return { message: '登录账号或密码不正确，请重新输入。' };
  }

  if (error.code === 'IMPERSONATION_READ_ONLY') {
    return { message: '只读观察模式不能执行写入操作。' };
  }

  if (error.code === 'PASSWORD_RESET_REQUIRED') {
    return { message: '请先修改初始密码后再访问业务功能。' };
  }

  if (error.code === 'FUTURE_MODULE_NOT_ENABLED') {
    return { message: '当前环境尚未开放该写入功能，本页仅支持只读查看。' };
  }

  if (error.code === 'TARGET_ACCOUNT_DISABLED') {
    return { message: '目标用户已停用，不能切换。' };
  }

  if (error.code === 'TARGET_ROLE_DISABLED') {
    return { message: '目标用户所属角色已停用，不能切换或分配。' };
  }

  if (error.code === 'SWITCH_TARGET_PERMISSION_ESCALATION') {
    return { message: '目标账户权限超出当前操作者，不能切换。' };
  }

  if (error.code === 'TARGET_PASSWORD_RESET_REQUIRED') {
    return { message: '目标用户需要先完成个人密码设置。' };
  }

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
    return { message: '该角色下仍有绑定用户，请先在用户管理将全部用户迁移到其他角色' };
  }

  return { message: error.message };
}

export function getApiErrorMessage(error: unknown, fallback = '操作失败，请稍后重试。') {
  return error instanceof ApiError ? getApiErrorGuidance(error).message : fallback;
}
