import type { NextFunction, Request, Response } from 'express';
import { backendLogger, safeErrorMetadata } from '../observability/logger.js';
import { loggableRequestId } from '../observability/requestId.js';
import { sendError } from '../types.js';

export function notFound(_request: Request, response: Response) {
  sendError(response, 404, 'NOT_FOUND', '接口不存在');
}

/**
 * Domain validation errors are thrown by the repositories/workflows as
 * `new Error('<STABLE_CODE>')`. They represent client input problems (HTTP 4xx),
 * not server faults, so we translate the known codes into clean 400 envelopes
 * with stable Chinese messages instead of leaking them through the generic
 * 500 path. Any error message not listed here is treated as an unexpected
 * server fault and the raw message is NEVER returned to the client.
 */
const domainValidationErrors: Record<string, { status: number; message: string }> = {
  INVALID_NUMERIC_VALUE: { status: 400, message: '数值字段必须是有效的非负数字；空字段不会按 0 保存。' },
  INVALID_QUOTE_PAYLOAD: { status: 400, message: '报价金额和底价必须是有效的正数。' },
  QUOTE_PLATFORM_SHOP_ARCHIVED: { status: 409, message: '店铺已归档，不能创建新报价。' },
  INVALID_EXPENSE_PAYLOAD: { status: 400, message: '费用金额必须是有效的正数。' },
  PRODUCT_CODE_REQUIRED: { status: 400, message: '产品编码为必填项。' },
  PRODUCT_NAME_REQUIRED: { status: 400, message: '产品名称为必填项。' },
  INVALID_PRODUCT_CODE: { status: 400, message: '产品编码只能包含大写字母、数字和连字符，且不能以连字符开头或结尾。' },
  DUPLICATE_PRODUCT_CODE: { status: 409, message: '产品编码已存在，请更换后再保存。' },
  DUPLICATE_PRODUCT_CATALOG_OPTION: { status: 409, message: '目录项 ID 或同类型目录编码已存在，请更换后再保存。' },
  PRODUCT_RELATION_CONFLICT: { status: 409, message: '产品关联已被其他操作更新，请刷新后重试。' },
  SALES_UNIT_NAME_REQUIRED: { status: 400, message: '货品名称为必填项。' },
  INVALID_SALES_UNIT_PRODUCT: { status: 400, message: '组成产品的兼容核算资料不存在；如暂不维护组成资料，请留空。' },
  DUPLICATE_SALES_UNIT_COMPONENT: { status: 400, message: '同一组合货品中不能重复添加同一个组成产品。' },
  INVALID_SALES_UNIT_COMPONENT_QUANTITY: { status: 400, message: '组成产品数量必须是正整数。' },
  INVALID_INVENTORY_DATE: { status: 400, message: '库存截止日期必须是有效日期。' },
  INVENTORY_SNAPSHOT_SCOPE_MISMATCH: { status: 409, message: '检查结果与当前库存日期不一致，请重新检查后导入。' },
  INVALID_INVENTORY_WAREHOUSE: { status: 400, message: '库存仓库不存在。' },
  INVENTORY_ARCHIVED_WAREHOUSE: { status: 400, message: '仓库已归档，无法导入。' },
  INVALID_INVENTORY_PRODUCT: { status: 400, message: '库存产品不存在。' },
  INVALID_INVENTORY_QUANTITY: { status: 400, message: '库存数量和箱规必须是有效的非负数字。' },
  DUPLICATE_INVENTORY_SNAPSHOT: { status: 400, message: '同一截止日期、仓库和产品只能保留一行库存。' },
  INVENTORY_UNMATCHED_PRODUCT: { status: 400, message: '存在未匹配产品的库存行，请手工指定产品或跳过后再确认。' },
  INVALID_INVENTORY_GOODS: { status: 400, message: '库存货品不存在或已归档，请通过下拉选单重新匹配。' },
  INVENTORY_UNMATCHED_GOODS: { status: 400, message: '存在未匹配货品的库存行，请通过下拉选单完成匹配后再确认。' },
  INVENTORY_GOODS_ID_REQUIRED: { status: 400, message: '确认库存前必须固定选择货品，请重新预览后再提交。' },
  INVENTORY_GOODS_CHANGED_DURING_CONFIRM: { status: 409, message: '确认期间货品信息已变化，请重新预览后再提交。' },
  INVENTORY_SKIP_REQUIRES_ZERO_QUANTITY: { status: 400, message: '只有库存为 0 的来源行可以选择不导入。' },
  EMPTY_INVENTORY_GOODS_ROWS: { status: 400, message: '库存文件中没有可确认的货品行，不会清空现有库存。' },
  DUPLICATE_INVENTORY_GOODS_CODE: { status: 409, message: '货品编号匹配到多个货品，请在货品中心处理重号后再导入。' },
  WAREHOUSE_NAME_REQUIRED: { status: 400, message: '仓库名称为必填项。' },
  WAREHOUSE_NAME_TOO_LONG: { status: 400, message: '仓库名称不能超过 80 个字符。' },
  WAREHOUSE_STATUS_INVALID: { status: 400, message: '仓库状态只能是启用或停用，归档只能通过删除归档接口产生。' },
  WAREHOUSE_ARCHIVED: { status: 409, message: '仓库已归档，不能编辑。' },
  WAREHOUSE_CODE_INVALID: { status: 400, message: '仓库编号只能包含大写字母、数字和连字符。' },
  WAREHOUSE_CODE_DUPLICATE: { status: 409, message: '仓库编号已存在，请更换后再保存。' },
  WAREHOUSE_NAME_DUPLICATE: { status: 409, message: '仓库名称已存在，请更换后再保存。' },
  INVALID_INVENTORY_FACTORY: { status: 400, message: '库存工厂不存在。' },
  INVENTORY_ARCHIVED_FACTORY: { status: 400, message: '工厂已归档，无法导入。' },
  INVALID_FACTORY_MATERIAL_TYPE: { status: 400, message: '物料类型只能是原料、包材、成品或其他。' },
  DUPLICATE_FACTORY_INVENTORY_SNAPSHOT: { status: 400, message: '同一截止日期、工厂、产品和批次只能保留一行库存。' },
  FACTORY_NAME_REQUIRED: { status: 400, message: '工厂名称为必填项。' },
  FACTORY_NAME_TOO_LONG: { status: 400, message: '工厂名称不能超过 80 个字符。' },
  FACTORY_STATUS_INVALID: { status: 400, message: '工厂状态只能是启用或停用，归档只能通过归档接口产生。' },
  FACTORY_CODE_INVALID: { status: 400, message: '工厂编号只能包含大写字母、数字和连字符。' },
  FACTORY_CODE_DUPLICATE: { status: 409, message: '工厂编号已存在，请更换后再保存。' },
  FACTORY_NAME_DUPLICATE: { status: 409, message: '工厂名称已存在，请更换后再保存。' },
  FACTORY_ARCHIVED: { status: 409, message: '工厂已归档，不能编辑。' },
  DUPLICATE_SALES_UNIT_CODE: { status: 409, message: '货品编号已存在，请更换后再保存。' },
  SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID: { status: 400, message: '货品编号导入存在错误，请修正后再确认。' },
  SALES_UNIT_WAREHOUSE_CODE_IMPORT_STALE: { status: 409, message: '导入数据已变化，请重新检查。' },
  INVALID_USER_MANAGER: { status: 400, message: '请选择有效的直属上级，或明确设为未设置。' },
  USER_MANAGER_CHANGED: { status: 409, message: '直属上级已被修改，请刷新用户列表后重试。' },
  USER_HIERARCHY_CYCLE: { status: 409, message: '不能将自己或自己的下属设为直属上级。' },
  USER_HIERARCHY_FORBIDDEN: { status: 403, message: '调整汇报关系需要用户管理及考核全员查看权限，请联系管理员。' },
  USER_HAS_REPORTS: { status: 409, message: '该用户仍有直属下属，请先调整汇报关系；离职请优先停用账号。' },
  INVALID_USER_ROLE: { status: 400, message: '用户角色不存在，请选择有效角色。' },
  INVALID_USER_STATUS: { status: 400, message: '用户状态只能是启用或停用。' },
  INVALID_ROLE_STATUS: { status: 400, message: '角色状态只能是启用或停用。' },
  UNKNOWN_ROLE_PERMISSION: { status: 400, message: '权限目录已变化，请刷新页面后重新选择权限。' },
  ROLE_ID_IMMUTABLE: { status: 400, message: '角色 ID 创建后不可修改。' },
  LAST_ACTIVE_ADMIN: { status: 409, message: '必须保留至少一个启用的系统管理员；请先配置另一位管理员。' },
  USER_MANAGEMENT_FORBIDDEN: { status: 403, message: '当前账号已无用户管理权限，请刷新页面。' },
  USER_ROLE_ASSIGNMENT_FORBIDDEN: { status: 403, message: '用户或角色授权已变化，不能管理超出当前授权上限的用户。' },
  SELF_USER_SECURITY_UPDATE_FORBIDDEN: { status: 409, message: '不能修改自己的角色、启停状态或初始密码。' },
  SELF_USER_DELETE_FORBIDDEN: { status: 409, message: '不能删除当前登录账号。' },
  ROLE_PERMISSION_ESCALATION: { status: 403, message: '角色授权已变化，不能维护超出当前授权上限的角色。' },
  SYSTEM_ROLE_IMMUTABLE: { status: 403, message: '内置系统管理员角色不可修改或删除。' },
  SELF_ROLE_PERMISSION_UPDATE_FORBIDDEN: { status: 403, message: '不能修改当前操作者自身角色的权限。' },
  SELF_ROLE_VISIBILITY_UPDATE_FORBIDDEN: { status: 403, message: '不能修改当前操作者自身角色的页面范围。' },
  SELF_ROLE_STATUS_UPDATE_FORBIDDEN: { status: 403, message: '不能修改当前操作者自身角色的启停状态。' },
  INVALID_VISIBLE_PAGES: { status: 400, message: '页面可见性必须为 null 或页面 key 字符串数组，且最多 200 项。' },
  INVALID_AUDIT_TIME_FILTER: { status: 400, message: '操作日志时间筛选必须是有效日期时间。' },
  DUPLICATE_LOGIN_ACCOUNT: { status: 409, message: '登录账号已存在，请更换后再保存。' },
  DUPLICATE_ROLE_ID: { status: 409, message: '角色 ID 已存在，请更换后再保存。' }
};

function payloadLimitMessage(error: unknown) {
  const limit = typeof (error as { limit?: unknown }).limit === 'number' ? (error as { limit: number }).limit : undefined;
  if (!limit) {
    return '上传内容超过接口限制，请拆分或精简后再上传。';
  }
  const limitMb = limit >= 1024 * 1024 ? `${Math.floor(limit / 1024 / 1024)} MB` : `${Math.floor(limit / 1024)} KB`;
  return `上传内容超过 ${limitMb}，请拆分或精简后再上传。`;
}

function isPayloadTooLarge(error: unknown) {
  const payload = error as { status?: unknown; type?: unknown };
  return payload.status === 413 || payload.type === 'entity.too.large';
}

function isInvalidJson(error: unknown) {
  const payload = error as { status?: unknown; type?: unknown };
  return payload.status === 400 && payload.type === 'entity.parse.failed';
}

export function errorHandler(error: unknown, _request: Request, response: Response, _next: NextFunction) {
  void _next;

  if (isPayloadTooLarge(error)) {
    sendError(response, 413, 'PAYLOAD_TOO_LARGE', payloadLimitMessage(error));
    return;
  }

  if (isInvalidJson(error)) {
    sendError(response, 400, 'INVALID_JSON_PAYLOAD', '请求内容不是有效的 JSON。');
    return;
  }

  const code = error instanceof Error ? error.message : '';
  const known = domainValidationErrors[code];
  if (known) {
    sendError(response, known.status, code, known.message);
    return;
  }

  // Unexpected server fault: keep the event classifiable server-side, but never
  // expose or log the raw message (it can leak SQL, paths, schema, etc.).
  if (process.env.NODE_ENV !== 'test') {
    backendLogger.error({
      event: 'unexpected_request_error',
      requestId: loggableRequestId(response.locals.requestId),
      error: safeErrorMetadata(error)
    });
  }
  sendError(response, 500, 'INTERNAL_ERROR', '服务器内部错误，请稍后再试或联系管理员。');
}
