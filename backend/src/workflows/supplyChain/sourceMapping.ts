import type {
  ProductionPolicy,
  SupplyChainArrival,
  SupplyChainBatch,
  SupplyChainGood,
  SupplyChainInput,
  SupplyChainIssue,
  SupplyChainPeriod,
  SupplyChainProduct,
  Warehouse
} from './model.js';

export const SUPPLY_CHAIN_FIELD_LABELS = {
  warehouseCode: '仓库编号',
  warehouseName: '仓库名称',
  frequency: '填报频率',
  warehouseStatus: '状态',
  /** Legacy shared mapping key. Prefer table-specific status keys for field IDs. */
  status: '状态',
  batchNo: '批次编号',
  batchWarehouse: '仓库',
  batchGoodsCode: '货品编号',
  productionDate: '生产日期',
  expiryDate: '到期日期',
  unitValue: '单位货值',
  currency: '币种',
  batchStatus: '状态',
  periodBatch: '所属批次',
  periodStart: '开始日期',
  periodEnd: '结束日期',
  opening: '期初',
  inbound: '入库',
  salesOutbound: '销售出库',
  otherOutbound: '其他出库',
  adjustment: '调整',
  closing: '盘点结存',
  confirmed: '已确认',
  adjustmentReason: '调整原因',
  policyProductCode: '产品编码',
  leadDays: '生产提前天数',
  transportDays: '运输提前天数',
  safetyDays: '安全天数',
  targetDays: '目标覆盖天数',
  minProduction: '最小生产量',
  multiple: '生产倍数',
  thresholds: '预警阈值',
  arrivalProductCode: '产品编码',
  arrivalWarehouse: '仓库',
  arrivalQuantity: '数量',
  arrivalDate: '到货日期',
  arrivalStatus: '状态'
} as const;

export type SupplyChainFieldKey = keyof typeof SUPPLY_CHAIN_FIELD_LABELS;
export type FeishuSourceRecord = { record_id: string; fields: Record<string, unknown> };

export type SupplyChainSource = {
  warehouseRecords: FeishuSourceRecord[];
  batchRecords: FeishuSourceRecord[];
  periodRecords: FeishuSourceRecord[];
  policyRecords: FeishuSourceRecord[];
  arrivalRecords: FeishuSourceRecord[];
  /** Sales units and components are read from Cogentia, never written by Feishu. */
  goods?: SupplyChainGood[];
  products?: SupplyChainProduct[];
  fields?: Partial<Record<SupplyChainFieldKey, string>>;
};

export type SupplyChainSourceMappingResult = { input: SupplyChainInput; issues: SupplyChainIssue[] };

function addIssue(issues: SupplyChainIssue[], code: string, message: string, entityType: SupplyChainIssue['entityType'], entityId?: string) {
  issues.push({ code, message, severity: 'error', entityType, entityId });
}

function fieldValue(record: FeishuSourceRecord, key: SupplyChainFieldKey, fields: SupplyChainSource['fields']) {
  const configured = fields?.[key];
  if (configured && Object.prototype.hasOwnProperty.call(record.fields, configured)) return record.fields[configured];
  if ((key === 'warehouseStatus' || key === 'batchStatus' || key === 'arrivalStatus') && fields?.status && Object.prototype.hasOwnProperty.call(record.fields, fields.status)) return record.fields[fields.status];
  const label = SUPPLY_CHAIN_FIELD_LABELS[key];
  if (Object.prototype.hasOwnProperty.call(record.fields, label)) return record.fields[label];
  if (key === 'frequency') return record.fields['更新频率'];
  return undefined;
}

function scalar(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of ['text', 'name', 'value']) {
      if (typeof record[key] === 'string' && record[key].trim()) return record[key].trim();
    }
  }
  if (Array.isArray(value) && value.length === 1) return scalar(value[0]);
  return null;
}

function numberValue(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const raw = scalar(value);
  if (raw === null || raw === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function boolValue(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  const normalized = scalar(value)?.toLowerCase();
  if (['true', '1', '是', '已确认', '确认'].includes(normalized ?? '')) return true;
  if (['false', '0', '否', '未确认', ''].includes(normalized ?? '')) return false;
  return null;
}

/** Handles Feishu v1 `{record_ids}`, record objects, and lark-cli `{id}` rows. */
function singleLink(value: unknown): string | null {
  const candidates: string[] = [];
  const collect = (item: unknown) => {
    if (!item || typeof item !== 'object') return;
    const record = item as Record<string, unknown>;
    if (Array.isArray(record.record_ids)) {
      for (const id of record.record_ids) if (typeof id === 'string' && id) candidates.push(id);
      return;
    }
    for (const key of ['record_id', 'id']) if (typeof record[key] === 'string' && record[key]) candidates.push(record[key] as string);
  };
  if (Array.isArray(value)) value.forEach(collect);
  else collect(value);
  const unique = [...new Set(candidates)];
  return unique.length === 1 ? unique[0]! : null;
}

function requiredText(record: FeishuSourceRecord, key: SupplyChainFieldKey, fields: SupplyChainSource['fields'], issues: SupplyChainIssue[], entityType: SupplyChainIssue['entityType']) {
  const value = scalar(fieldValue(record, key, fields));
  if (!value) addIssue(issues, 'SOURCE_REQUIRED_FIELD_MISSING', `缺少字段“${SUPPLY_CHAIN_FIELD_LABELS[key]}”。`, entityType, record.record_id);
  return value ?? '';
}

function dateValue(value: unknown): string | null {
  const raw = scalar(value);
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  // Bitable DateTime fields are returned as millisecond timestamps by v1 API.
  if (/^\d{12,14}$/.test(raw)) {
    const date = new Date(Number(raw));
    if (Number.isNaN(date.valueOf())) return null;
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
    const year = part('year');
    const month = part('month');
    const day = part('day');
    return year && month && day ? `${year}-${month}-${day}` : null;
  }
  return null;
}

function requiredDate(record: FeishuSourceRecord, key: SupplyChainFieldKey, fields: SupplyChainSource['fields'], issues: SupplyChainIssue[], entityType: SupplyChainIssue['entityType']) {
  const value = dateValue(fieldValue(record, key, fields));
  if (!value) addIssue(issues, 'SOURCE_DATE_INVALID', `字段“${SUPPLY_CHAIN_FIELD_LABELS[key]}”必须是有效日期。`, entityType, record.record_id);
  return value ?? '';
}

function normalizeFrequency(value: string) {
  if (['day', '每日', '日'].includes(value)) return 'day' as const;
  if (['week', '每周', '周'].includes(value)) return 'week' as const;
  return null;
}

function thresholdsValue(value: unknown): number[] | null {
  if (value === undefined || value === null || value === '') return null;
  const text = scalar(value);
  if (!text) return null;
  const numbers = text.split(/[，,、\s]+/).filter(Boolean).map(Number);
  return numbers.length && numbers.every((item) => Number.isFinite(item)) ? numbers : null;
}

/**
 * Converts only the five supply-chain Bitable tables. Links are required to be
 * single-valued and identifiers are resolved through the source record id; no
 * text relation is guessed. Goods and products remain Cogentia-owned master data.
 */
export function mapSupplyChainSource(source: SupplyChainSource): SupplyChainSourceMappingResult {
  const issues: SupplyChainIssue[] = [];
  const warehouses: Warehouse[] = source.warehouseRecords.map((record) => {
    const id = requiredText(record, 'warehouseCode', source.fields, issues, 'warehouse');
    const name = requiredText(record, 'warehouseName', source.fields, issues, 'warehouse');
    const rawFrequency = requiredText(record, 'frequency', source.fields, issues, 'warehouse');
    const frequency = normalizeFrequency(rawFrequency);
    if (!frequency) addIssue(issues, 'WAREHOUSE_FREQUENCY_INVALID', '填报频率只能是每日或每周。', 'warehouse', record.record_id);
    return { id, name, frequency: frequency ?? 'day', status: scalar(fieldValue(record, 'warehouseStatus', source.fields)) ?? '' };
  });
  const warehouseByRecordId = new Map(source.warehouseRecords.map((record, index) => [record.record_id, warehouses[index]!.id]));
  const goodsByCode = new Map((source.goods ?? []).map((good) => [good.code, good]));
  const productsByCode = new Map((source.products ?? []).flatMap((product) => product.code ? [[product.code, product.id] as const] : []));

  const batches: SupplyChainBatch[] = source.batchRecords.map((record) => {
    const warehouseLink = singleLink(fieldValue(record, 'batchWarehouse', source.fields));
    if (!warehouseLink) addIssue(issues, 'SOURCE_SINGLE_LINK_REQUIRED', '批次“仓库”必须是一个有效关联。', 'batch', record.record_id);
    const warehouseId = warehouseLink ? warehouseByRecordId.get(warehouseLink) : undefined;
    if (!warehouseId) addIssue(issues, 'SOURCE_LINK_TARGET_INVALID', '批次关联的仓库不存在。', 'batch', record.record_id);
    const goodsCode = requiredText(record, 'batchGoodsCode', source.fields, issues, 'batch');
    if (!goodsByCode.has(goodsCode)) addIssue(issues, 'SOURCE_GOODS_UNKNOWN', '批次货品编号未在 Cogentia 货品主数据中找到。', 'batch', record.record_id);
    const unitValue = numberValue(fieldValue(record, 'unitValue', source.fields));
    if (fieldValue(record, 'unitValue', source.fields) !== undefined && fieldValue(record, 'unitValue', source.fields) !== null && unitValue === null) addIssue(issues, 'SOURCE_NUMBER_INVALID', '单位货值必须是数字或为空。', 'batch', record.record_id);
    return {
      id: record.record_id, sourceRecordId: record.record_id, warehouseId: warehouseId ?? '', goodsCode,
      batchNo: requiredText(record, 'batchNo', source.fields, issues, 'batch'),
      productionDate: requiredDate(record, 'productionDate', source.fields, issues, 'batch'),
      expiryDate: requiredDate(record, 'expiryDate', source.fields, issues, 'batch'),
      unitValue, currency: scalar(fieldValue(record, 'currency', source.fields)), status: scalar(fieldValue(record, 'batchStatus', source.fields)) ?? ''
    };
  });
  const batchIds = new Set(batches.map((batch) => batch.id));

  const periods: SupplyChainPeriod[] = source.periodRecords.map((record) => {
    const batchId = singleLink(fieldValue(record, 'periodBatch', source.fields));
    if (!batchId) addIssue(issues, 'SOURCE_SINGLE_LINK_REQUIRED', '期间“所属批次”必须是一个有效关联。', 'period', record.record_id);
    else if (!batchIds.has(batchId)) addIssue(issues, 'SOURCE_LINK_TARGET_INVALID', '期间关联的批次不存在。', 'period', record.record_id);
    const number = (key: SupplyChainFieldKey) => {
      const raw = fieldValue(record, key, source.fields);
      const value = numberValue(raw);
      if (raw !== undefined && raw !== null && raw !== '' && value === null) addIssue(issues, 'SOURCE_NUMBER_INVALID', `字段“${SUPPLY_CHAIN_FIELD_LABELS[key]}”必须是数字或为空。`, 'period', record.record_id);
      return value;
    };
    const confirmed = boolValue(fieldValue(record, 'confirmed', source.fields));
    if (confirmed === null) addIssue(issues, 'SOURCE_BOOLEAN_INVALID', '字段“已确认”必须是布尔值。', 'period', record.record_id);
    return { id: record.record_id, batchId: batchId ?? '', startDate: requiredDate(record, 'periodStart', source.fields, issues, 'period'), endDate: requiredDate(record, 'periodEnd', source.fields, issues, 'period'), opening: number('opening'), inbound: number('inbound'), salesOutbound: number('salesOutbound'), otherOutbound: number('otherOutbound'), adjustment: number('adjustment'), closing: number('closing'), confirmed: confirmed ?? false, adjustmentReason: scalar(fieldValue(record, 'adjustmentReason', source.fields)) };
  });

  const resolveProduct = (record: FeishuSourceRecord, key: 'policyProductCode' | 'arrivalProductCode', entityType: 'policy' | 'arrival') => {
    const code = requiredText(record, key, source.fields, issues, entityType);
    const productId = productsByCode.get(code);
    if (!productId) addIssue(issues, 'SOURCE_PRODUCT_UNKNOWN', '产品编码未在 Cogentia 产品主数据中找到。', entityType, record.record_id);
    return productId ?? '';
  };
  const policies: ProductionPolicy[] = source.policyRecords.map((record) => {
    const number = (key: SupplyChainFieldKey) => numberValue(fieldValue(record, key, source.fields));
    const rawThresholds = fieldValue(record, 'thresholds', source.fields);
    const thresholds = thresholdsValue(rawThresholds);
    const thresholdsSpecified = rawThresholds !== undefined && rawThresholds !== null && !(typeof rawThresholds === 'string' && !rawThresholds.trim()) && !(Array.isArray(rawThresholds) && rawThresholds.length === 0);
    if (thresholdsSpecified && thresholds === null) addIssue(issues, 'SOURCE_THRESHOLDS_INVALID', '字段“预警阈值”必须是逗号分隔的数字。', 'policy', record.record_id);
    return { productId: resolveProduct(record, 'policyProductCode', 'policy'), leadDays: number('leadDays'), transportDays: number('transportDays'), safetyDays: number('safetyDays'), targetDays: number('targetDays'), minProduction: number('minProduction'), multiple: number('multiple'), thresholds };
  });
  const arrivals: SupplyChainArrival[] = source.arrivalRecords.map((record) => {
    const warehouseLink = singleLink(fieldValue(record, 'arrivalWarehouse', source.fields));
    if (!warehouseLink) addIssue(issues, 'SOURCE_SINGLE_LINK_REQUIRED', '在途“仓库”必须是一个有效关联。', 'arrival', record.record_id);
    const warehouseId = warehouseLink ? warehouseByRecordId.get(warehouseLink) : undefined;
    if (!warehouseId) addIssue(issues, 'SOURCE_LINK_TARGET_INVALID', '在途关联的仓库不存在。', 'arrival', record.record_id);
    const quantity = numberValue(fieldValue(record, 'arrivalQuantity', source.fields));
    if (quantity === null) addIssue(issues, 'SOURCE_NUMBER_INVALID', '在途数量必须是数字。', 'arrival', record.record_id);
    return { id: record.record_id, productId: resolveProduct(record, 'arrivalProductCode', 'arrival'), warehouseId: warehouseId ?? '', quantity: quantity ?? Number.NaN, arrivalDate: requiredDate(record, 'arrivalDate', source.fields, issues, 'arrival'), status: scalar(fieldValue(record, 'arrivalStatus', source.fields)) ?? '' };
  });

  return { input: { warehouses, goods: source.goods ?? [], products: source.products ?? [], batches, periods, policies, arrivals }, issues };
}
