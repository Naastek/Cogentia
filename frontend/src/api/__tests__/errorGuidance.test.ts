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

  it('explains roles with assigned users', () => {
    expect(getApiErrorGuidance(new ApiError(409, 'ROLE_HAS_ASSIGNED_USERS', 'cannot delete')).message).toBe(
      '该角色下仍有绑定用户，请先在用户管理转移或停用'
    );
  });

  it('falls back to the backend message and non-API fallback', () => {
    expect(getApiErrorGuidance(new ApiError(400, 'VALIDATION_FAILED', '金额必须为非负数')).message).toBe('金额必须为非负数');
    expect(getApiErrorMessage(new Error('network'), '网络异常')).toBe('网络异常');
  });
});
