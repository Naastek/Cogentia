import { describe, expect, it } from 'vitest';
import { ApiError } from '../client';
import { getApiErrorGuidance, getApiErrorMessage } from '../errorGuidance';

describe('getApiErrorGuidance', () => {
  it.each([
    ['CONFIRMATION_VERSION_CHANGED', '考核内容已变化，请刷新查看新版后再确认。'],
    ['DEADLINE_CHANGED', '截止日期已被修改，请刷新后重新设置。'],
    ['DEADLINE_CLOSED', '本月确认窗口已关闭，不能再次确认或重新开放。'],
    ['ASSESSMENT_CONFIRMATION_CHANGED', '新版尚未确认，请等待员工重新确认，或明确选择已确认版本打印。']
  ])('explains assessment conflicts without exposing diagnostics: %s', (code, expected) => {
    expect(getApiErrorMessage(new ApiError(409, code, 'private backend detail'))).toBe(expected);
  });

  it('guides locked settlement month write failures to month close', () => {
    expect(getApiErrorGuidance(new ApiError(409, 'SETTLEMENT_MONTH_LOCKED', '后端锁账提示'))).toEqual({
      message: '该月份已锁账，不能再写入。如需调整请前往 月结与锁账 页面查看状态',
      actionHint: '前往月结与锁账页面查看锁账状态'
    });
  });

  it('normalizes unauthenticated errors', () => {
    expect(getApiErrorGuidance(new ApiError(401, 'UNAUTHORIZED', 'token expired')).message).toBe('登录状态已失效，请重新登录');
  });

  it('explains forbidden errors without exposing permission codes', () => {
    expect(getApiErrorGuidance(new ApiError(403, 'PERMISSION_DENIED', 'forbidden', { requiredPermission: 'quote.create' })).message).toBe(
      '当前账号不能执行此操作，请联系系统管理员调整角色权限'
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
      '不能修改自身角色权限，请联系其他有权限的管理员处理。'
    );
    expect(getApiErrorGuidance(new ApiError(403, 'ROLE_PERMISSION_ESCALATION', '不能授予超出上限的权限')).message).toBe(
      '不能维护超出当前账号授权范围的角色或权限，请联系系统管理员。'
    );
    expect(getApiErrorGuidance(new ApiError(400, 'PERMISSION_DEPENDENCY_MISSING', '写权限缺少查看依赖')).message).toBe(
      '授予写入权限时，请同时选择对应的查看权限。'
    );
  });

  it('explains roles with assigned users', () => {
    expect(getApiErrorGuidance(new ApiError(409, 'ROLE_HAS_ASSIGNED_USERS', 'cannot delete')).message).toBe(
      '该角色下仍有绑定用户，请先在用户管理将全部用户迁移到其他角色'
    );
  });

  it.each([
    ['WAREHOUSE_SHOP_MAPPING_STALE', '店铺匹配已被其他操作修改，请刷新后重新核对。'],
    ['SHOP_MAPPING_CORRECTION_REFUND_CONFLICT', '受影响的销售订单已有退款关联，不能自动改配店铺。请先处理退款关联。'],
    ['WAREHOUSE_SHOP_MAPPING_PROCESSING_TIMEOUT', '店铺匹配仍在后台处理中，请稍后刷新核对最终结果。']
  ])('keeps actionable warehouse shop mapping recovery for %s', (code, expected) => {
    expect(getApiErrorMessage(new ApiError(409, code, '内部任务和订单信息'), '匹配保存失败，请重试。')).toBe(expected);
  });

  it('explains account-switch role and permission ceilings', () => {
    expect(getApiErrorGuidance(new ApiError(409, 'TARGET_ROLE_DISABLED', 'disabled')).message).toBe(
      '目标用户所属角色已停用，不能切换或分配。'
    );
    expect(getApiErrorGuidance(new ApiError(403, 'SWITCH_TARGET_PERMISSION_ESCALATION', 'too privileged')).message).toBe(
      '目标账户权限超出当前操作者，不能切换。'
    );
  });

  it('provides reviewed validation guidance without echoing arbitrary validation text', () => {
    expect(getApiErrorGuidance(new ApiError(400, 'VALIDATION_FAILED', '金额字段对应的内部账户表校验失败')).message).toBe(
      '请检查必填项、金额和数量的格式及取值后再提交。'
    );
    expect(getApiErrorMessage(new Error('network'), '网络异常')).toBe('网络异常');
  });

  it.each([
    [400, 'UNKNOWN_VALIDATION', '内部账户表中的口令字段读取失败'],
    [422, 'UNKNOWN_FIELD', 'cost_cents on products_private violates constraint'],
    [409, 'UNKNOWN_CONFLICT', '内部事务编号与任务队列冲突'],
    [500, 'INTERNAL_ERROR', '数据库口令和连接信息'],
    [503, 'INVALID_EXPENSE_PAYLOAD', 'upstream database timeout'],
    [400, 'toString', 'prototype key'],
    [400, '__proto__', 'prototype key']
  ])('uses the caller fallback for status %s / %s without exposing diagnostics', (status, code, message) => {
    const error = new ApiError(status, code, message, { field: 'private_column', value: 'private_value' }, 'internal-request-id');
    expect(getApiErrorGuidance(error, '本次保存未完成，请稍后重试。')).toEqual({ message: '本次保存未完成，请稍后重试。' });
    expect(getApiErrorMessage(error, '本次保存未完成，请稍后重试。')).toBe('本次保存未完成，请稍后重试。');
    expect(getApiErrorMessage(error)).toBe('操作失败，请稍后重试。');
  });

  it.each([
    ['PLATFORM_ORDER_IMPORT_STALE_CHECK', '来源数据已变化，请重新检查文件后再确认。'],
    ['PLATFORM_ORDER_IMPORT_NOT_CLEAN', '该批次仍有错误，请处理检查结果中的错误后重新检查，再确认导入。']
  ])('preserves platform order recheck instructions for %s', (code, expected) => {
    const error = new ApiError(409, code, '内部订单版本与批次校验字段不一致', { internalVersion: 'private-value' }, 'private-request-id');
    expect(getApiErrorMessage(error, '确认导入失败。')).toBe(expected);
  });

  it.each([
    'CONTENT_IMPORT_REPORT_UNSUPPORTED',
    'CONTENT_IMPORT_REPORT_UNRECOGNIZED'
  ])('guides unsupported content workbooks without suggesting a manual template bypass: %s', (code) => {
    const error = new ApiError(422, code, '内部模板字段和自动推断信息', { supportedReportTypes: ['private-type'] });
    expect(getApiErrorMessage(error, '文件校验失败。')).toBe(
      '文件格式不在当前支持的内容报表范围内，请上传受支持平台导出的原始报表；请勿通过手动指定类型跳过格式核对。'
    );
  });

  it.each([
    [400, 'SALES_MONTHLY_STATS_FILE_REQUIRED', '请上传销量附件 XLSX 文件。'],
    [422, 'SALES_MONTHLY_STATS_XLSX_INVALID', '无法读取销量附件，请确认文件是有效的 XLSX 后重新上传。'],
    [422, 'SALES_MONTHLY_STATS_NO_SHEETS', '没有可用的工作表金额合计。请确认各销量工作表 J 列最后一行填写合计金额，再重新上传核对。'],
    [409, 'SALES_MONTHLY_STATS_PREVIEW_STALE', '本次核对结果已确认或已被更新，请重新上传附件核对。'],
    [404, 'SALES_MONTHLY_STATS_PREVIEW_NOT_FOUND', '找不到本次核对结果，请重新上传附件核对。'],
    [400, 'SALES_MONTHLY_STATS_INVALID_FEE', '请检查费用名称（1 至 80 字）、加减方向及备注（最多 200 字）；每位销售最多填写 40 条费用。'],
    [404, 'SALES_MONTHLY_STATS_USER_NOT_FOUND', '所选销售不存在或已停用，请重新选择有效的销售人员。'],
    [404, 'SALES_MONTHLY_STATS_PERSON_NOT_FOUND', '找不到该月份的销售人员记录，请刷新月度统计后重新选择。']
  ])('keeps monthly sales recovery for %s / %s and suppresses diagnostics', (status, code, expected) => {
    const error = new ApiError(status, code, 'sales_monthly_stat_previews 内部字段读取失败', { internalId: 'private-value' }, 'private-request-id');
    expect(getApiErrorMessage(error, '核对失败，请重试。')).toBe(expected);
    expect(getApiErrorMessage(new ApiError(503, code, error.message), '核对服务暂时不可用。')).toBe('核对服务暂时不可用。');
  });

  it.each([
    ['INVALID_COST_VERSION_PAYLOAD', '请至少填写一个有效的非负成本金额；空字段不会按 0 保存。'],
    ['INVALID_PRICE_VERSION_PAYLOAD', '请填写有效的非负价格，折扣比例须在 0 到 1 之间；空字段不会按 0 保存。'],
    ['INVALID_QUOTE_PAYLOAD', '报价和底价必须大于 0，佣金须为有效的非负数；空字段不会按 0 保存。'],
    ['INVALID_EXPENSE_PAYLOAD', '请填写有效且大于 0 的费用金额；空字段不会按 0 保存。'],
    ['SALES_MONTHLY_STATS_INVALID_AMOUNT', '请检查金额的有效性、小数位数（最多六位）及该字段允许的取值范围。'],
    ['OUTBOUND_RECONCILIATION_REFUND_AMOUNT_INVALID', '退款金额必须在 0 元与当前分配金额之间。'],
    ['OUTBOUND_IMPORT_MAPPING_REQUIRED', '请读取工作簿，选择工作表、表头行并完成必填字段匹配。'],
    ['IMPORT_TEMPLATE_COLUMNS_MISSING', '文件缺少当前模板要求的关键列，请对照模板补齐后重新上传。'],
    ['IMPORT_TEMPLATE_COLUMNS_MISMATCH', '文件缺少当前模板要求的关键列，请对照模板补齐后重新上传。'],
    ['IMPORT_TEMPLATE_BINDING_CHANGED', '仓库的当前模板已经更新，请重新加载后再保存或导入。'],
    ['OUTBOUND_IMPORT_REPLACE_CONFIRMATION_REQUIRED', '覆盖数据需要再次确认，请核对覆盖范围后再提交。'],
    ['OUTBOUND_IMPORT_RECONCILIATION_PROTECTED', '所选范围已有人工对账记录，不能覆盖。请改用增量导入以保留对账项目和人工金额。'],
    ['OUTBOUND_IMPORT_RECONCILIATION_BASIS_CHANGED', '导入内容改变了已人工对账的金额依据，本次导入未写入。请核对原始文件并联系负责人处理更正。']
  ])('keeps actionable business guidance for %s without server-owned copy', (code, expected) => {
    const error = new ApiError(422, code, '内部实现信息，不应回显', { requiredPermission: 'private.permission' }, 'private-request-id');
    expect(getApiErrorMessage(error, '通用失败提示')).toBe(expected);
  });
});
