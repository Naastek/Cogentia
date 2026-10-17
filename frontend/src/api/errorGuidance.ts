import { ApiError } from './client';

export interface ApiErrorGuidance {
  message: string;
  actionHint?: string;
}

const DEFAULT_ERROR_MESSAGE = '操作失败，请稍后重试。';

// Only reviewed, application-owned copy may reach user feedback. A recognized
// code is not permission to echo the server message or its diagnostic details.
const BUSINESS_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  PRICE_CALENDAR_INVALID: '请检查日期范围、重复或重叠的上架价、活动数值及适用范围。活动和上架价时段最多一年，查看范围最多 93 天。',
  PRICE_CALENDAR_DEPENDENCY: '引用的步骤必须存在、未归档且排在当前步骤之前；请检查循环依赖和规则顺序。',
  PRICE_CALENDAR_CALCULATION: '活动在部分日期或客群下无法计算：请检查引用步骤的日期、客群及互斥组，优惠不得使金额低于零。',
  PRICE_CALENDAR_NEGATIVE: '计算后金额低于零，请减少优惠或修改计算基准。',
  PRICE_CALENDAR_CHANGED: '价格日历已被其他窗口更新；当前修改已保留，请核对并刷新后重试。',
  PRICE_CALENDAR_SHOP_NOT_FOUND: '店铺不存在，请刷新店铺列表。',
  PRICE_CALENDAR_SHOP_ARCHIVED: '店铺已归档，不能修改价格日历。',
  INVALID_APPROVAL_DRAFT: '草稿中的金额、日期或附件无效，请检查后保存。',
  INVALID_APPROVAL_FILE: '附件无效或不属于当前草稿，请重新选择。',
  APPROVAL_DRAFT_CHANGED: '草稿已被其他窗口更新，当前填写内容仍保留，请核对最新版本。',
  APPROVAL_ALREADY_SUBMITTED: '这条记录已不是可编辑草稿，请返回列表查看当前状态。',
  SELF_APPLICANT_REQUIRED: '旧代填草稿仅可查看，请新建本人发起的审批。',
  APPROVAL_NOT_FOUND: '找不到这条审批记录，请返回列表重新选择。',
  INVALID_DEADLINE: '请选择考核月份首日或之后的有效截止日期。',
  DEADLINE_CHANGED: '截止日期已被修改，请刷新后重新设置。',
  DEADLINE_CLOSED: '本月确认窗口已关闭，不能再次确认或重新开放。',
  CONFIRMATION_VERSION_CHANGED: '考核内容已变化，请刷新查看新版后再确认。',
  INVALID_CONFIRMATION: '请刷新考核内容后再确认。',
  NOT_SELF: '只能确认本人账号匹配的考核。',
  ASSESSMENT_NOT_CONFIRMED: '员工尚未确认考核，不能导出打印。',
  ASSESSMENT_CONFIRMATION_CHANGED: '新版尚未确认，请等待员工重新确认，或明确选择已确认版本打印。',
  ASSESSMENT_CONFIRMATION_MISSING: '所选确认版本不存在，请刷新后重新选择。',
  INVALID_CONFIRMATION_VERSION: '请选择有效的已确认版本。',
  ASSESSMENT_INCOMPLETE: '考核资料尚未完整，当前内容不能确认或正式打印。',
  ASSESSMENT_SOURCE_UNVERIFIED: '考核来源需要核对，请查看来源状态或联系管理员。',
  SOURCE_CONFIG_CHANGED: '来源配置已变化，请先完成一次成功同步。',
  SELF_ROLE_PERMISSION_UPDATE_FORBIDDEN: '不能修改自身角色权限，请联系其他有权限的管理员处理。',
  ROLE_PERMISSION_ESCALATION: '不能维护超出当前账号授权范围的角色或权限，请联系系统管理员。',
  PERMISSION_DEPENDENCY_MISSING: '授予写入权限时，请同时选择对应的查看权限。',
  INVALID_USER_ROLE: '请选择有效且已启用的用户角色。',
  USER_ROLE_REQUIRED: '请选择用户角色后再保存。',
  INVALID_LOGIN_PAYLOAD: '请输入登录账号和密码。',
  INVALID_PASSWORD_PAYLOAD: '请输入当前密码和至少 8 位的新密码。',
  IMPERSONATION_EXIT_REQUIRED: '请先退出当前只读观察，再切换到其他账户。',
  INVALID_SWITCH_PAYLOAD: '请选择要切换的用户。',
  VALIDATION_FAILED: '请检查必填项、金额和数量的格式及取值后再提交。',
  INVALID_COST_VERSION_PAYLOAD: '请至少填写一个有效的非负成本金额；空字段不会按 0 保存。',
  INVALID_PRICE_VERSION_PAYLOAD: '请填写有效的非负价格，折扣比例须在 0 到 1 之间；空字段不会按 0 保存。',
  INVALID_QUOTE_PAYLOAD: '报价和底价必须大于 0，佣金须为有效的非负数；空字段不会按 0 保存。',
  INVALID_EXPENSE_PAYLOAD: '请填写有效且大于 0 的费用金额；空字段不会按 0 保存。',
  SALES_MONTHLY_STATS_INVALID_AMOUNT: '请检查金额的有效性、小数位数（最多六位）及该字段允许的取值范围。',
  SALES_MONTHLY_STATS_FILE_REQUIRED: '请上传销量附件 XLSX 文件。',
  SALES_MONTHLY_STATS_XLSX_INVALID: '无法读取销量附件，请确认文件是有效的 XLSX 后重新上传。',
  SALES_MONTHLY_STATS_NO_SHEETS: '没有可用的工作表金额合计。请确认各销量工作表 J 列最后一行填写合计金额，再重新上传核对。',
  SALES_MONTHLY_STATS_PREVIEW_STALE: '本次核对结果已确认或已被更新，请重新上传附件核对。',
  SALES_MONTHLY_STATS_PREVIEW_NOT_FOUND: '找不到本次核对结果，请重新上传附件核对。',
  SALES_MONTHLY_STATS_INVALID_FEE: '请检查费用名称（1 至 80 字）、加减方向及备注（最多 200 字）；每位销售最多填写 40 条费用。',
  SALES_MONTHLY_STATS_USER_NOT_FOUND: '所选销售不存在或已停用，请重新选择有效的销售人员。',
  SALES_MONTHLY_STATS_PERSON_NOT_FOUND: '找不到该月份的销售人员记录，请刷新月度统计后重新选择。',
  CONTENT_IMPORT_REPORT_UNSUPPORTED: '文件格式不在当前支持的内容报表范围内，请上传受支持平台导出的原始报表；请勿通过手动指定类型跳过格式核对。',
  CONTENT_IMPORT_REPORT_UNRECOGNIZED: '文件格式不在当前支持的内容报表范围内，请上传受支持平台导出的原始报表；请勿通过手动指定类型跳过格式核对。',
  PLATFORM_ORDER_INVALID_AMOUNT: '订单金额必须是非负数且最多保留两位小数。',
  PLATFORM_ORDER_IMPORT_STALE_CHECK: '来源数据已变化，请重新检查文件后再确认。',
  PLATFORM_ORDER_IMPORT_NOT_CLEAN: '该批次仍有错误，请处理检查结果中的错误后重新检查，再确认导入。',
  DEALER_PRICE_INVALID_DECIMAL: '经销商单价必须大于 0 且最多保留两位小数。',
  DEALER_PRICE_INVALID_CENTS: '经销商单价必须大于 0 且最多保留两位小数。',
  DEALER_PRICE_INVALID_RANGE: '结束日期必须晚于生效日期。',
  DEALER_PRICE_RANGE_CONFLICT: '该店铺与货品已有重叠的启用价格区间，请调整生效或结束日期。',
  DEALER_PRICE_IMPORT_DIRTY_CONFIRM: '价格数据或导入状态已变化，请重新检查文件后再确认。',
  DEALER_PRICE_IMPORT_NOT_CLEAN: '请先处理价格导入检查中的冲突和错误，再确认导入。',
  INVALID_GOODS_CORRECTION_QUANTITY: '组成数量必须是正整数。',
  INVALID_SETTLEMENT_MONTH: '请选择有效的结算月份。',
  SETTLEMENT_MONTH_MISMATCH: '结算月份必须与业务日期所属月份一致。',
  OUTBOUND_IMPORT_RECONCILIATION_PROTECTED: '所选范围已有人工对账记录，不能覆盖。请改用增量导入以保留对账项目和人工金额。',
  OUTBOUND_IMPORT_RECONCILIATION_BASIS_CHANGED: '导入内容改变了已人工对账的金额依据，本次导入未写入。请核对原始文件并联系负责人处理更正。',
  OUTBOUND_IMPORT_REPLACE_CONFIRMATION_REQUIRED: '覆盖数据需要再次确认，请核对覆盖范围后再提交。',
  OUTBOUND_IMPORT_REPLACE_MONTH_REQUIRED: '覆盖数据前，请先选择数据月份。',
  OUTBOUND_IMPORT_REPLACE_SCOPE_REQUIRED: '覆盖数据前，请先选择有效的日期范围。',
  OUTBOUND_IMPORT_REPLACE_RANGE_UNSUPPORTED: '覆盖只支持完整单月；多月或精确日期请使用增量导入。',
  OUTBOUND_IMPORT_UNMATCHED: '请先处理导入检查中的未匹配项和校验错误，再确认导入。',
  OUTBOUND_IMPORT_STALE: '导入依据已变化，请重新检查文件后再确认。',
  OUTBOUND_IMPORT_ALREADY_CONFIRMED: '这次导入已经确认，请查看导入结果，不要重复提交。',
  OUTBOUND_IMPORT_BATCH_NOT_CONFIRMABLE: '这次导入暂不能确认，请刷新并检查导入状态。',
  OUTBOUND_IMPORT_PROCESSING_STATE_CHANGED: '导入状态已变化，请刷新后查看。',
  OUTBOUND_IMPORT_SOURCE_FILE_REQUIRED: '无法恢复这次导入的原始文件，请重新上传并检查。',
  OUTBOUND_IMPORT_MAPPING_SNAPSHOT_REQUIRED: '请重新上传并读取工作簿，确认工作表、表头行和必填字段匹配后再检查。',
  OUTBOUND_IMPORT_MAPPING_REQUIRED: '请读取工作簿，选择工作表、表头行并完成必填字段匹配。',
  OUTBOUND_IMPORT_SELECTION_INVALID: '请重新读取工作簿，选择有效的工作表和表头行。',
  OUTBOUND_IMPORT_WORKBOOK_CHANGED: '上传文件已变化，请重新读取工作簿并确认字段匹配。',
  OUTBOUND_IMPORT_QUANTITY_ONLY_CONFLICT: '仅导入数量时，请取消销售金额列匹配后重新检查。',
  OUTBOUND_IMPORT_IDENTITY_REQUIRED: '请为每行补齐系统单号、明细子单号和货品编号。',
  OUTBOUND_IMPORT_FILENAME_REQUIRED: '请重新选择带有效文件名的导入文件。',
  OUTBOUND_IMPORT_FILE_REQUIRED: '请上传 XLSX 文件。',
  OUTBOUND_IMPORT_XLSX_INVALID: '无法读取工作簿，请确认文件是有效的 XLSX 后重新上传。',
  OUTBOUND_IMPORT_ROWS_REQUIRED: '文件中没有可导入的数据，请检查后重新上传。',
  OUTBOUND_IMPORT_DATE_RANGE_REVERSED: '开始日期不能晚于结束日期。',
  OUTBOUND_IMPORT_WAREHOUSE_NOT_FOUND: '请选择有效且未归档的仓库后重新导入。',
  OUTBOUND_INCREMENTAL_SOURCE_IDENTITY_AMBIGUOUS: '仓库历史明细存在重复的系统单号、明细子单号和货品编号组合，请先核对数据。',
  IMPORT_TEMPLATE_BINDING_CHANGED: '仓库的当前模板已经更新，请重新加载后再保存或导入。',
  IMPORT_TEMPLATE_BINDING_VERSION_INVALID: '请重新选择仓库，加载当前模板后再保存或导入。',
  IMPORT_TEMPLATE_BINDING_REQUIRED: '请重新选择仓库，加载当前模板后再导入。',
  IMPORT_TEMPLATE_USAGE_REQUIRED: '请先确认仓库已设置当前模板，再重新选择文件导入。',
  IMPORT_TEMPLATE_OVERRIDE_DISABLED: '导入只能使用仓库当前模板；如需调整，请先在仓库设置中更新模板。',
  IMPORT_TEMPLATE_LOCKED_MAPPING_CHANGED: '当前模板的字段匹配不能临时更改，请先在仓库设置中更新模板。',
  IMPORT_TEMPLATE_FIELDS_REQUIRED: '请完成模板字段匹配。',
  IMPORT_TEMPLATE_REQUIRED_FIELDS_MISSING: '请补齐模板中标记为必填的字段匹配。',
  IMPORT_TEMPLATE_FIELD_MAPPING_DUPLICATE: '同一来源列不能匹配多个字段，请检查字段匹配。',
  IMPORT_TEMPLATE_SELECTED_HEADER_DUPLICATE: '已匹配的来源列存在重名，请将这些列名改为唯一后重新上传。',
  IMPORT_TEMPLATE_FIELD_NOT_IN_HEADER: '匹配列不在模板表头中，请重新读取模板并检查字段匹配。',
  IMPORT_TEMPLATE_COLUMNS_MISSING: '文件缺少当前模板要求的关键列，请对照模板补齐后重新上传。',
  IMPORT_TEMPLATE_COLUMNS_MISMATCH: '文件缺少当前模板要求的关键列，请对照模板补齐后重新上传。',
  IMPORT_TEMPLATE_HEADER_ROW_MISSING: '文件缺少当前模板指定的表头行，请对照模板检查工作表和表头位置。',
  IMPORT_TEMPLATE_STRUCTURE_MISMATCH: '文件与当前模板的工作表或表头行不一致，请更新模板或更换文件。',
  IMPORT_TEMPLATE_KIND_MISMATCH: '所选模板与当前导入类型不一致，请重新选择。',
  IMPORT_TEMPLATE_NOT_FOUND: '所选模板不存在或已经归档，请重新选择仓库并加载当前模板。',
  IMPORT_TEMPLATE_NAME_INVALID: '模板名称需要填写 2 至 80 个字符。',
  IMPORT_TEMPLATE_REGION_MODE_CONFLICT: '完整地址与省、市、区分列只能选择一种。',
  OUTBOUND_RECONCILIATION_REFUND_AMOUNT_INVALID: '退款金额必须在 0 元与当前分配金额之间。',
  OUTBOUND_RECONCILIATION_ACTUAL_AMOUNT_INVALID: '实际收款金额必须在 0 元与当前分配金额之间。',
  OUTBOUND_RECONCILIATION_ALLOCATION_TOTAL_MISMATCH: '分配金额合计必须等于当前包裹的导入金额，请核对各行分配。',
  OUTBOUND_RECONCILIATION_SOURCE_AMOUNT_CONFLICT: '包裹导入金额不完整或不一致，请先核对金额。',
  REGION_CORRECTION_REASON_REQUIRED: '请填写地域修正原因。',
  REGION_CORRECTION_REASON_TOO_LONG: '地域修正原因不能超过 500 个字符。',
  REGION_CORRECTION_INVALID: '请选择匹配的有效省、市和区县。',
  AI_ANALYSIS_RATE_LIMITED: 'AI 分析请求过于频繁，请稍后重试。',
  WAREHOUSE_SHOP_MAPPING_STALE: '店铺匹配已被其他操作修改，请刷新后重新核对。',
  WAREHOUSE_SHOP_FIELD_VALUE_STALE: '来源店铺字段值已变化，请刷新后重新核对。',
  WAREHOUSE_ARCHIVED: '仓库已归档，不能修改店铺字段匹配。',
  SHOP_ARCHIVED: '所选系统店铺已归档，请重新选择。',
  SHOP_CORRECTION_ATTRIBUTION_CONFLICT: '目标店铺同一订单已有不同的销售归属，请先核对订单归属。',
  SHOP_MAPPING_CORRECTION_REFUND_CONFLICT: '受影响的销售订单已有退款关联，不能自动改配店铺。请先处理退款关联。',
  SHOP_MAPPING_CORRECTION_LEDGER_INVALID: '历史归属纠正依据已变化，请刷新后重新保存。',
  SHOP_MAPPING_CORRECTION_SHOP_TYPE_CHANGED: '受影响订单的店铺结算类型已变化，请先核对结算类型和价格。',
  WAREHOUSE_SHOP_MAPPING_PROCESSING_FAILED: '店铺匹配后台处理失败，请刷新后重新核对。',
  WAREHOUSE_SHOP_MAPPING_PROCESSING_TIMEOUT: '店铺匹配仍在后台处理中，请稍后刷新核对最终结果。',
  WAREHOUSE_SHOP_MAPPING_STATUS_UNAVAILABLE: '暂时无法确认店铺匹配任务状态，请稍后刷新核对最终结果。'
};

function isPermissionError(error: ApiError) {
  const code = error.code.toUpperCase();
  return ['FORBIDDEN', 'ACCESS_DENIED', 'PERMISSION_DENIED', 'MISSING_PERMISSION', 'INSUFFICIENT_PERMISSION'].includes(code);
}

export function getApiErrorGuidance(error: ApiError, fallback = DEFAULT_ERROR_MESSAGE): ApiErrorGuidance {
  // Server failures must not be mistaken for validation or expose raw diagnostics.
  if (error.status >= 500) return { message: fallback };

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
    return {
      message: '当前账号不能执行此操作，请联系系统管理员调整角色权限'
    };
  }

  if (error.code === 'ROLE_HAS_ASSIGNED_USERS') {
    return { message: '该角色下仍有绑定用户，请先在用户管理将全部用户迁移到其他角色' };
  }

  return { message: Object.hasOwn(BUSINESS_ERROR_MESSAGES, error.code) ? BUSINESS_ERROR_MESSAGES[error.code] : fallback };
}

export function getApiErrorMessage(error: unknown, fallback = DEFAULT_ERROR_MESSAGE) {
  return error instanceof ApiError ? getApiErrorGuidance(error, fallback).message : fallback;
}
