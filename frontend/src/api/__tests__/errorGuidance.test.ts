import { describe, expect, it } from 'vitest';
import { ApiError } from '../client';
import { getApiErrorGuidance, getApiErrorMessage } from '../errorGuidance';

describe('getApiErrorGuidance', () => {
  it('guides locked settlement month write failures to month close', () => {
    expect(getApiErrorGuidance(new ApiError(409, 'SETTLEMENT_MONTH_LOCKED', '后端锁账提示'))).toEqual({
      message: '该月份已锁账，不能再写入。如需调整请前往 月结与锁账 页面查看状态',
      actionHint: '前往月结与锁账页面查看锁账状态'
    });
  });

  it('normalizes unauthenticated errors', () => {
    expect(getApiErrorGuidance(new ApiError(401, 'UNAUTHORIZED', 'token expired')).message).toBe('登录状态已失效，请重新登录');
  });

  it('includes the missing permission code for forbidden errors', () => {
    expect(getApiErrorGuidance(new ApiError(403, 'PERMISSION_DENIED', 'forbidden', { requiredPermission: 'quote.create' })).message).toBe(
      '当前账号缺少所需权限（quote.create），请联系系统管理员开通'
    );
  });

  it('uses the login rate-limit guidance instead of a credential error', () => {
    expect(getApiErrorGuidance(new ApiError(429, 'LOGIN_RATE_LIMITED', 'backend message')).message).toBe(
      '登录失败次数过多，请稍后再试。'
    );
  });

  it('does not mislabel business 403 responses as missing permissions', () => {
    expect(getApiErrorGuidance(new ApiError(403, 'IMPERSONATION_READ_ONLY', 'backend message')).message).toBe(
      '只读观察模式不能执行写入操作。'
    );
    expect(getApiErrorGuidance(new ApiError(403, 'PASSWORD_RESET_REQUIRED', 'backend message')).message).toBe(
      '请先修改初始密码后再访问业务功能。'
    );
    expect(getApiErrorGuidance(new ApiError(403, 'SELF_ROLE_PERMISSION_UPDATE_FORBIDDEN', '不能修改自身角色权限')).message).toBe(
      '不能修改自身角色权限'
    );
    expect(getApiErrorGuidance(new ApiError(403, 'ROLE_PERMISSION_ESCALATION', '不能授予超出上限的权限')).message).toBe(
      '不能授予超出上限的权限'
    );
    expect(getApiErrorGuidance(new ApiError(400, 'PERMISSION_DEPENDENCY_MISSING', '写权限缺少查看依赖')).message).toBe(
      '写权限缺少查看依赖'
    );
  });

  it('explains roles with assigned users', () => {
    expect(getApiErrorGuidance(new ApiError(409, 'ROLE_HAS_ASSIGNED_USERS', 'cannot delete')).message).toBe(
      '该角色下仍有绑定用户，请先在用户管理将全部用户迁移到其他角色'
    );
  });

  it('explains account-switch role and permission ceilings', () => {
    expect(getApiErrorGuidance(new ApiError(409, 'TARGET_ROLE_DISABLED', 'disabled')).message).toBe(
      '目标用户所属角色已停用，不能切换或分配。'
    );
    expect(getApiErrorGuidance(new ApiError(403, 'SWITCH_TARGET_PERMISSION_ESCALATION', 'too privileged')).message).toBe(
      '目标账户权限超出当前操作者，不能切换。'
    );
  });

  it('falls back to the backend message and non-API fallback', () => {
    expect(getApiErrorGuidance(new ApiError(400, 'VALIDATION_FAILED', '金额必须为非负数')).message).toBe('金额必须为非负数');
    expect(getApiErrorMessage(new Error('network'), '网络异常')).toBe('网络异常');
  });
});
