import type {
  EvaluatedBatch,
  EvaluatedPeriod,
  ProductionPolicy,
  ProductionForecast,
  SupplyChainAlert,
  SupplyChainEvaluation,
  SupplyChainInput,
  SupplyChainIssue,
  SupplyChainPeriod
} from './model.js';

const DAY_MS = 86_400_000;
const DEFAULT_THRESHOLDS = [1 / 3, 1 / 2, 2 / 3];

function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function daysBetween(startDate: string, endDate: string) {
  return Math.round((Date.parse(`${endDate}T00:00:00.000Z`) - Date.parse(`${startDate}T00:00:00.000Z`)) / DAY_MS);
}

function normalizedStatus(status: string) { return status.trim().toLowerCase(); }
function inventoryAvailableStatus(status: string) { return ['启用', '有效', '可用', 'active', 'available'].includes(normalizedStatus(status)); }
function warehouseEnabledStatus(status: string) { return ['启用', 'active', 'enabled'].includes(normalizedStatus(status)); }
function confirmedArrivalStatus(status: string) { return ['已确认', 'confirmed'].includes(normalizedStatus(status)); }
function knownWarehouseStatus(status: string) { return ['启用', 'active', 'enabled', '停用', 'disabled', 'inactive', '冻结', '已归档', 'archived'].includes(normalizedStatus(status)); }
function knownInventoryStatus(status: string) { return ['启用', '有效', '可用', 'active', 'available', '停用', 'disabled', 'inactive', '冻结', '归档', '已归档', 'archived', '已清零'].includes(normalizedStatus(status)); }
function knownArrivalStatus(status: string) { return ['已确认', 'confirmed', '待确认', 'pending', '待到货', '已到货', '取消', '已取消', 'cancelled', '冻结'].includes(normalizedStatus(status)); }

function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function issue(
  issues: SupplyChainIssue[],
  code: string,
  message: string,
  entityType: SupplyChainIssue['entityType'],
  entityId?: string,
  severity: SupplyChainIssue['severity'] = 'error'
) {
  issues.push({ code, message, severity, entityType, entityId });
}

function validNonNegative(value: number | null | undefined) {
  return value === null || value === undefined || (Number.isFinite(value) && value >= 0);
}

function finiteNonNegative(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function roundedUp(value: number, multiple: number) {
  return Math.ceil(value / multiple) * multiple;
}

function expectedClosing(period: SupplyChainPeriod) {
  if (
    period.opening === null || period.inbound === null || period.salesOutbound === null
    || period.otherOutbound === null || period.adjustment === null
  ) return null;
  return period.opening + period.inbound - period.salesOutbound - period.otherOutbound + period.adjustment;
}

type ForecastLot = { quantity: number; expiryDate: string | null };

function simulateStockout(input: {
  asOfDate: string;
  dailyDemand: number;
  initialLots: ForecastLot[];
  arrivals: Array<{ quantity: number; arrivalDate: string }>;
  horizonDays: number;
  targetDate: string | null;
}) {
  const lots = input.initialLots.map((lot) => ({ ...lot }));
  let stockoutDate: string | null = null;
  let quantityAtTarget: number | null = null;
  for (let offset = 0; offset <= input.horizonDays; offset += 1) {
    const date = addDays(input.asOfDate, offset);
    for (let index = lots.length - 1; index >= 0; index -= 1) {
      if (lots[index]!.expiryDate && lots[index]!.expiryDate! < date) lots.splice(index, 1);
    }
    for (const arrival of input.arrivals) if (arrival.arrivalDate === date) lots.push({ quantity: arrival.quantity, expiryDate: null });
    const available = lots.reduce((total, lot) => total + lot.quantity, 0);
    if (stockoutDate === null && available + 1e-9 < input.dailyDemand) stockoutDate = date;
    let remainingDemand = input.dailyDemand;
    lots.sort((left, right) => (left.expiryDate ?? '9999-12-31').localeCompare(right.expiryDate ?? '9999-12-31'));
    for (const lot of lots) {
      const used = Math.min(lot.quantity, remainingDemand);
      lot.quantity -= used;
      remainingDemand -= used;
      if (remainingDemand <= 1e-9) break;
    }
    if (date === input.targetDate) quantityAtTarget = lots.reduce((total, lot) => total + lot.quantity, 0);
  }
  return { date: stockoutDate, status: stockoutDate ? 'projected' as const : 'not_in_horizon' as const, quantityAtTarget };
}

export function evaluateSupplyChain(input: SupplyChainInput, options: { asOfDate?: string } = {}): SupplyChainEvaluation {
  const issues: SupplyChainIssue[] = [];
  const asOfDate = options.asOfDate ?? input.periods.map((period) => period.endDate).filter(isDate).sort().at(-1) ?? '';
  if (!isDate(asOfDate)) issue(issues, 'AS_OF_DATE_INVALID', '预测日期必须是有效日期。', 'source');

  const warehouses = new Map(input.warehouses.map((warehouse) => [warehouse.id, warehouse]));
  const goodsByCode = new Map(input.goods.map((good) => [good.code, good]));
  const products = new Map((input.products ?? []).map((product) => [product.id, product]));
  const batches = new Map(input.batches.map((batch) => [batch.id, batch]));
  const periodsByBatch = new Map<string, SupplyChainPeriod[]>();
  const periodIds = new Set<string>();
  const periodIssueIds = new Set<string>();

  for (const warehouse of input.warehouses) {
    if (!warehouse.id || !warehouse.name || !['day', 'week'].includes(warehouse.frequency)) {
      issue(issues, 'WAREHOUSE_INVALID', '仓库必须有编码、名称和日/周更新频率。', 'warehouse', warehouse.id);
    }
    if (!knownWarehouseStatus(warehouse.status)) issue(issues, 'WAREHOUSE_STATUS_INVALID', '仓库状态未知，不能作为供应链预测范围。', 'warehouse', warehouse.id);
  }
  for (const good of input.goods) {
    if (!good.id || !good.code || !good.name || !good.unit) issue(issues, 'GOOD_INVALID', '货品必须有编码、名称和计量单位。', 'good', good.id);
    if (!good.components.length) issue(issues, 'GOOD_COMPONENTS_MISSING', '货品未配置组成产品，无法推算生产需求。', 'good', good.id);
    const componentIds = new Set<string>();
    for (const component of good.components) {
      if (!component.productId || !Number.isInteger(component.quantity) || component.quantity <= 0 || componentIds.has(component.productId)) {
        issue(issues, 'GOOD_COMPONENT_INVALID', '组成产品必须唯一且数量为正整数。', 'good', good.id);
      }
      componentIds.add(component.productId);
      const product = products.get(component.productId);
      if (!product) issue(issues, 'PRODUCT_MASTER_MISSING', '组成产品未在 Cogentia 产品主数据中找到。', 'good', good.id);
      else if (!product.unit) issue(issues, 'PRODUCT_UNIT_MISSING', '组成产品缺少计量单位，无法确认组合换算语义。', 'good', good.id);
    }
  }
  for (const batch of input.batches) {
    const warehouse = warehouses.get(batch.warehouseId);
    if (!warehouse) issue(issues, 'BATCH_WAREHOUSE_INVALID', '批次关联的仓库不存在。', 'batch', batch.id);
    if (!goodsByCode.has(batch.goodsCode)) issue(issues, 'BATCH_GOODS_INVALID', '批次关联的货品编号不存在。', 'batch', batch.id);
    if (!batch.id || !batch.batchNo || !batch.sourceRecordId) issue(issues, 'BATCH_SOURCE_ID_REQUIRED', '批次必须保留飞书来源 record_id 与批号。', 'batch', batch.id);
    if (!isDate(batch.productionDate) || !isDate(batch.expiryDate) || (isDate(batch.productionDate) && isDate(batch.expiryDate) && batch.expiryDate <= batch.productionDate)) {
      issue(issues, 'BATCH_DATES_INVALID', '批次生产日期和到期日期无效。', 'batch', batch.id);
    }
    if (batch.unitValue !== null && !finiteNonNegative(batch.unitValue)) issue(issues, 'BATCH_UNIT_VALUE_INVALID', '批次货值必须为空或非负数。', 'batch', batch.id);
    if (!knownInventoryStatus(batch.status)) issue(issues, 'BATCH_STATUS_INVALID', '批次状态未知，不能计入可用库存。', 'batch', batch.id);
  }
  for (const arrival of input.arrivals) {
    if (!warehouses.has(arrival.warehouseId) || !products.has(arrival.productId) || !finiteNonNegative(arrival.quantity) || !isDate(arrival.arrivalDate)) {
      issue(issues, 'ARRIVAL_INVALID', '在途记录必须关联有效仓库和产品，并填写非负数量与有效到货日期。', 'arrival', arrival.id);
    }
    if (!knownArrivalStatus(arrival.status)) issue(issues, 'ARRIVAL_STATUS_INVALID', '在途状态未知，不能计入预测。', 'arrival', arrival.id);
  }

  for (const period of input.periods) {
    if (periodIds.has(period.id)) {
      issue(issues, 'PERIOD_ID_DUPLICATE', '期间记录重复。', 'period', period.id);
      periodIssueIds.add(period.id);
    }
    periodIds.add(period.id);
    if (!batches.has(period.batchId)) {
      issue(issues, 'PERIOD_BATCH_INVALID', '期间记录关联的批次不存在。', 'period', period.id);
      periodIssueIds.add(period.id);
    }
    if (!isDate(period.startDate) || !isDate(period.endDate) || period.startDate > period.endDate) {
      issue(issues, 'PERIOD_DATES_INVALID', '期间起止日期无效。', 'period', period.id);
      periodIssueIds.add(period.id);
    }
    for (const [key, value] of Object.entries({ opening: period.opening, inbound: period.inbound, salesOutbound: period.salesOutbound, otherOutbound: period.otherOutbound, closing: period.closing })) {
      if (!validNonNegative(value)) {
        issue(issues, 'PERIOD_QUANTITY_INVALID', `${key} 必须为空或非负数。`, 'period', period.id);
        periodIssueIds.add(period.id);
      }
    }
    if (period.adjustment !== null && (!Number.isFinite(period.adjustment))) {
      issue(issues, 'PERIOD_ADJUSTMENT_INVALID', '调整数量必须为空或有限数字。', 'period', period.id);
      periodIssueIds.add(period.id);
    }
    if (period.adjustment !== null && period.adjustment !== 0 && !period.adjustmentReason?.trim()) {
      issue(issues, 'ADJUSTMENT_REASON_REQUIRED', '有调整数量时必须填写调整原因。', 'period', period.id);
      periodIssueIds.add(period.id);
    }
    const list = periodsByBatch.get(period.batchId) ?? [];
    list.push(period);
    periodsByBatch.set(period.batchId, list);
  }

  for (const [batchId, periods] of periodsByBatch) {
    const batch = batches.get(batchId);
    const warehouse = batch ? warehouses.get(batch.warehouseId) : undefined;
    const ordered = [...periods].sort((left, right) => left.startDate.localeCompare(right.startDate) || left.id.localeCompare(right.id));
    let previous: SupplyChainPeriod | undefined;
    for (const period of ordered) {
      const expected = expectedClosing(period);
      if (period.confirmed && (expected === null || period.closing === null)) {
        issue(issues, 'CONFIRMED_PERIOD_INCOMPLETE', '已确认期间必须完整填写期初、出入库、调整和盘点结存。', 'period', period.id);
        periodIssueIds.add(period.id);
      }
      if (period.confirmed && expected !== null && period.closing !== null && Math.abs(expected - period.closing) > 1e-9) {
        issue(issues, 'CLOSING_RECONCILIATION_FAILED', '盘点结存不等于期初加入库减出库加调整。', 'period', period.id);
        periodIssueIds.add(period.id);
      }
      if (!period.confirmed) {
        issue(issues, 'PERIOD_UNCONFIRMED', '未确认期间只供展示，不能用于库存或预测。', 'period', period.id, 'warning');
        periodIssueIds.add(period.id);
      }
      if (warehouse && isDate(period.startDate) && isDate(period.endDate)) {
        const spanDays = daysBetween(period.startDate, period.endDate) + 1;
        const expectedSpan = warehouse.frequency === 'day' ? 1 : 7;
        if (spanDays !== expectedSpan) {
          issue(issues, 'PERIOD_FREQUENCY_MISMATCH', `该仓库按${warehouse.frequency === 'day' ? '日' : '周'}维护，期间长度不匹配。`, 'period', period.id);
          periodIssueIds.add(period.id);
        }
      }
      if (previous && isDate(previous.endDate) && isDate(period.startDate)) {
        const gap = daysBetween(previous.endDate, period.startDate);
        if (gap <= 0) {
          issue(issues, 'PERIOD_OVERLAP', '同一批次的期间不能重叠。', 'period', period.id);
          periodIssueIds.add(period.id);
        } else if (gap !== 1) {
          issue(issues, 'PERIOD_MISSING', '同一批次存在缺失期间。', 'period', period.id);
          periodIssueIds.add(period.id);
        }
        if (previous.confirmed && period.confirmed && previous.closing !== null && period.opening !== null && Math.abs(previous.closing - period.opening) > 1e-9) {
          issue(issues, 'OPENING_NOT_CONTINUOUS', '本期初值未衔接上一期盘点结存。', 'period', period.id);
          periodIssueIds.add(period.id);
        }
        if (!previous.confirmed && period.confirmed) {
          issue(issues, 'UNCONFIRMED_GAP', '已确认期间前存在未确认期间，不能可靠计算预测。', 'period', period.id);
          periodIssueIds.add(period.id);
        }
      }
      previous = period;
    }
  }

  const evaluatedPeriods: EvaluatedPeriod[] = input.periods.map((period) => ({
    ...period,
    expectedClosing: expectedClosing(period),
    validForForecast: period.confirmed && !periodIssueIds.has(period.id)
  }));
  const evaluatedPeriodsByBatch = new Map<string, EvaluatedPeriod[]>();
  for (const period of evaluatedPeriods) {
    const list = evaluatedPeriodsByBatch.get(period.batchId) ?? [];
    list.push(period);
    evaluatedPeriodsByBatch.set(period.batchId, list);
  }

  const evaluatedBatches: EvaluatedBatch[] = input.batches.map((batch) => {
    const good = goodsByCode.get(batch.goodsCode);
    const warehouse = warehouses.get(batch.warehouseId);
    const observed = [...(evaluatedPeriodsByBatch.get(batch.id) ?? [])]
      .filter((period) => period.endDate <= asOfDate)
      .sort((left, right) => right.endDate.localeCompare(left.endDate));
    const latestObserved = observed[0];
    const latest = observed.find((period) => period.validForForecast);
    const datesValid = isDate(batch.productionDate) && isDate(batch.expiryDate) && isDate(asOfDate);
    const shelfDays = datesValid ? daysBetween(batch.productionDate, batch.expiryDate) : 0;
    const progress = datesValid && shelfDays > 0 ? daysBetween(batch.productionDate, asOfDate) / shelfDays : null;
    const snapshotCurrent = Boolean(latest && latest.id === latestObserved?.id && warehouse && daysBetween(latest.endDate, asOfDate) <= (warehouse.frequency === 'day' ? 1 : 7));
    const expired = progress === null ? null : progress >= 1;
    const validQuantity = snapshotCurrent && warehouseEnabledStatus(warehouse?.status ?? '') && !expired && inventoryAvailableStatus(batch.status) ? latest?.closing ?? null : null;
    return {
      ...batch,
      goodsName: good?.name ?? null,
      unit: good?.unit ?? null,
      latestClosing: latest?.closing ?? null,
      latestClosingDate: latest?.endDate ?? null,
      latestClosingStatus: !latest ? 'unavailable' : snapshotCurrent ? 'current' : 'stale',
      shelfLifeProgress: progress,
      expired,
      inventoryValue: validQuantity === null || batch.unitValue === null ? null : validQuantity * batch.unitValue
    };
  });

  const policyIds = new Set<string>();
  const policiesWithValidThresholds = new Set<string>();
  const firstPolicyByProduct = new Map<string, ProductionPolicy>();
  for (const policy of input.policies) {
    if (policyIds.has(policy.productId)) issue(issues, 'POLICY_DUPLICATE', '同一产品只能配置一条生产策略。', 'policy', policy.productId);
    policyIds.add(policy.productId);
    if (!firstPolicyByProduct.has(policy.productId)) firstPolicyByProduct.set(policy.productId, policy);
    const thresholdsValid = policy.thresholds === null || policy.thresholds === undefined || (
      policy.thresholds.length === 3
      && policy.thresholds.every((value) => Number.isFinite(value) && value > 0 && value < 1)
      && policy.thresholds[0]! < policy.thresholds[1]!
      && policy.thresholds[1]! < policy.thresholds[2]!
    );
    if (!thresholdsValid) issue(issues, 'POLICY_THRESHOLDS_INVALID', '保质期预警阈值必须是三个递增且介于 0 和 1 之间的数值。', 'policy', policy.productId);
    else policiesWithValidThresholds.add(policy.productId);
  }

  const alerts: SupplyChainAlert[] = [];
  for (const batch of evaluatedBatches) {
    if (batch.shelfLifeProgress === null || !warehouseEnabledStatus(warehouses.get(batch.warehouseId)?.status ?? '') || !inventoryAvailableStatus(batch.status)) continue;
    const componentPolicies = (goodsByCode.get(batch.goodsCode)?.components ?? [])
      .map((component) => firstPolicyByProduct.get(component.productId))
      .filter((policy): policy is ProductionPolicy => policy !== undefined && policiesWithValidThresholds.has(policy.productId));
    const thresholdSources = componentPolicies.length ? componentPolicies.map((policy) => policy.thresholds ?? DEFAULT_THRESHOLDS) : [DEFAULT_THRESHOLDS];
    const thresholds = DEFAULT_THRESHOLDS.map((_fallback, index) => Math.min(...thresholdSources.map((policyThresholds) => policyThresholds[index]!)));
    const level = batch.shelfLifeProgress >= 1 ? 'expired'
      : batch.shelfLifeProgress >= thresholds[2]! ? 'two_thirds'
        : batch.shelfLifeProgress >= thresholds[1]! ? 'one_half'
          : batch.shelfLifeProgress >= thresholds[0]! ? 'one_third' : null;
    if (level) alerts.push({ batchId: batch.id, warehouseId: batch.warehouseId, goodsCode: batch.goodsCode, level, shelfLifeProgress: batch.shelfLifeProgress, productionDate: batch.productionDate, expiryDate: batch.expiryDate });
  }

  const forecasts: ProductionForecast[] = [];
  const warehouseProductKeys = new Set<string>();
  const batchesByWarehouseProduct = new Map<string, EvaluatedBatch[]>();
  const activeBatchesByWarehouseProduct = new Map<string, EvaluatedBatch[]>();
  const periodsByWarehouseProduct = new Map<string, EvaluatedPeriod[]>();
  const arrivalsByWarehouseProduct = new Map<string, typeof input.arrivals>();
  const componentQuantitiesByGoodsCode = new Map<string, Map<string, number>>();
  const warehouseProductKey = (warehouseId: string, productId: string) => `${warehouseId}::${productId}`;

  for (const [goodsCode, good] of goodsByCode) {
    const componentQuantities = new Map<string, number>();
    for (const component of good.components) if (!componentQuantities.has(component.productId)) componentQuantities.set(component.productId, component.quantity);
    componentQuantitiesByGoodsCode.set(goodsCode, componentQuantities);
  }
  for (const batch of evaluatedBatches) {
    const componentQuantities = componentQuantitiesByGoodsCode.get(batch.goodsCode) ?? new Map<string, number>();
    for (const productId of componentQuantities.keys()) {
      const key = warehouseProductKey(batch.warehouseId, productId);
      const relevantBatches = batchesByWarehouseProduct.get(key) ?? [];
      relevantBatches.push(batch);
      batchesByWarehouseProduct.set(key, relevantBatches);
      if (inventoryAvailableStatus(batch.status)) {
        const activeBatches = activeBatchesByWarehouseProduct.get(key) ?? [];
        activeBatches.push(batch);
        activeBatchesByWarehouseProduct.set(key, activeBatches);
      }
      if (warehouseEnabledStatus(warehouses.get(batch.warehouseId)?.status ?? '')) warehouseProductKeys.add(key);
    }
  }
  for (const period of evaluatedPeriods) {
    const batch = batches.get(period.batchId);
    if (!batch) continue;
    for (const productId of componentQuantitiesByGoodsCode.get(batch?.goodsCode ?? '')?.keys() ?? []) {
      const key = warehouseProductKey(batch.warehouseId, productId);
      const relevantPeriods = periodsByWarehouseProduct.get(key) ?? [];
      relevantPeriods.push(period);
      periodsByWarehouseProduct.set(key, relevantPeriods);
    }
  }
  for (const arrival of input.arrivals) {
    const key = warehouseProductKey(arrival.warehouseId, arrival.productId);
    const arrivals = arrivalsByWarehouseProduct.get(key) ?? [];
    arrivals.push(arrival);
    arrivalsByWarehouseProduct.set(key, arrivals);
  }
  for (const policy of input.policies) {
    for (const warehouse of input.warehouses) if (warehouseEnabledStatus(warehouse.status)) warehouseProductKeys.add(warehouseProductKey(warehouse.id, policy.productId));
  }
  const hasForecastWideSourceError = issues.some((entry) => entry.severity === 'error' && (entry.entityType === 'good' || entry.entityType === 'warehouse'));
  const policyErrorIds = new Set(issues.filter((entry) => entry.severity === 'error' && entry.entityType === 'policy').flatMap((entry) => entry.entityId === undefined ? [] : [entry.entityId]));
  const batchErrorIds = new Set(issues.filter((entry) => entry.severity === 'error' && entry.entityType === 'batch').flatMap((entry) => entry.entityId === undefined ? [] : [entry.entityId]));
  const periodErrorIds = new Set(issues.filter((entry) => entry.severity === 'error' && entry.entityType === 'period').flatMap((entry) => entry.entityId === undefined ? [] : [entry.entityId]));
  const arrivalErrorIds = new Set(issues.filter((entry) => entry.severity === 'error' && entry.entityType === 'arrival').flatMap((entry) => entry.entityId === undefined ? [] : [entry.entityId]));
  for (const key of [...warehouseProductKeys].sort()) {
    const [warehouseId, productId] = key.split('::');
    const lookupKey = warehouseProductKey(warehouseId!, productId!);
    const product = products.get(productId!);
    const policy = firstPolicyByProduct.get(productId!);
    const reasons: string[] = [];
    const validPolicy = Boolean(policy) && [policy!.leadDays, policy!.transportDays, policy!.safetyDays, policy!.targetDays, policy!.minProduction, policy!.multiple]
      .every(finiteNonNegative) && Number(policy!.multiple) > 0;
    if (!policy) reasons.push('未配置生产策略。');
    else if (!validPolicy) reasons.push('生产策略参数不完整或无效。');
    if (!product) reasons.push('产品主数据缺失。');
    const relevantBatches = batchesByWarehouseProduct.get(lookupKey) ?? [];
    const activeRelevantBatches = activeBatchesByWarehouseProduct.get(lookupKey) ?? [];
    const relevantPeriods = periodsByWarehouseProduct.get(lookupKey) ?? [];
    const demandPeriods = relevantPeriods.filter((period) => period.validForForecast && period.endDate <= asOfDate);
    const demandWindows = new Map<string, { startDate: string; endDate: string; quantity: number }>();
    for (const period of demandPeriods) {
      const key = `${period.startDate}::${period.endDate}`;
      const window = demandWindows.get(key) ?? { startDate: period.startDate, endDate: period.endDate, quantity: 0 };
      const batch = batches.get(period.batchId);
      window.quantity += (period.salesOutbound ?? 0) * (componentQuantitiesByGoodsCode.get(batch?.goodsCode ?? '')?.get(productId!) ?? 0);
      demandWindows.set(key, window);
    }
    const recentWindows = [...demandWindows.values()].sort((left, right) => right.endDate.localeCompare(left.endDate));
    const contiguous: typeof recentWindows = [];
    for (const window of recentWindows) {
      const newer = contiguous.at(-1);
      if (newer && daysBetween(window.endDate, newer.startDate) !== 1) break;
      contiguous.push(window);
    }
    const demandDays = contiguous.reduce((total, window) => total + daysBetween(window.startDate, window.endDate) + 1, 0);
    const demandQuantity = contiguous.reduce((total, window) => total + window.quantity, 0);
    if (contiguous.length < 2 || demandDays < 7) reasons.push('最近连续的已确认销售出库样本不足。');
    if (activeRelevantBatches.some((batch) => batch.latestClosing === null || batch.shelfLifeProgress === null || batch.latestClosingStatus !== 'current')) reasons.push('批次结存或效期信息不完整，或不是当前有效确认。');
    const sourceErrors = hasForecastWideSourceError
      || policyErrorIds.has(productId!)
      || relevantBatches.some((batch) => batchErrorIds.has(batch.id))
      || relevantPeriods.some((period) => periodErrorIds.has(period.id))
      || (arrivalsByWarehouseProduct.get(lookupKey) ?? []).some((arrival) => arrivalErrorIds.has(arrival.id));
    if (sourceErrors) reasons.push('相关台账存在未解决校验问题。');
    const averageDailyDemand = demandDays > 0 ? demandQuantity / demandDays : null;
    const replenishmentDays = validPolicy ? Number(policy!.leadDays) + Number(policy!.transportDays) : null;
    const replenishmentDate = replenishmentDays === null ? null : addDays(asOfDate, replenishmentDays);
    const componentQuantity = (batch: EvaluatedBatch) => componentQuantitiesByGoodsCode.get(batch.goodsCode)?.get(productId!) ?? 0;
    const arrivals = validPolicy && replenishmentDate !== null
      ? (arrivalsByWarehouseProduct.get(lookupKey) ?? []).filter((arrival) => confirmedArrivalStatus(arrival.status) && finiteNonNegative(arrival.quantity) && isDate(arrival.arrivalDate) && arrival.arrivalDate <= replenishmentDate).reduce((total, arrival) => total + arrival.quantity, 0)
      : null;
    const availableQuantity = activeRelevantBatches.every((batch) => batch.latestClosingStatus === 'current')
      ? activeRelevantBatches.reduce((total, batch) => total + (batch.latestClosing ?? 0) * componentQuantity(batch) * (batch.expired ? 0 : 1), 0) : null;
    const reorderPoint = validPolicy && averageDailyDemand !== null ? averageDailyDemand * (Number(policy!.leadDays) + Number(policy!.transportDays) + Number(policy!.safetyDays)) : null;
    const targetQuantity = validPolicy && averageDailyDemand !== null ? averageDailyDemand * Number(policy!.targetDays) : null;
    const horizonDays = validPolicy ? Math.min(365, Math.max(30, Math.ceil(Number(policy!.leadDays) + Number(policy!.transportDays) + Number(policy!.safetyDays) + Number(policy!.targetDays)))) : 0;
    const stockout = averageDailyDemand !== null && averageDailyDemand > 0 && availableQuantity !== null
      ? simulateStockout({
        asOfDate,
        dailyDemand: averageDailyDemand,
        initialLots: activeRelevantBatches.filter((batch) => batch.latestClosingStatus === 'current' && !batch.expired).map((batch) => ({ quantity: (batch.latestClosing ?? 0) * componentQuantity(batch), expiryDate: batch.expiryDate })),
        arrivals: (arrivalsByWarehouseProduct.get(lookupKey) ?? []).filter((arrival) => confirmedArrivalStatus(arrival.status) && finiteNonNegative(arrival.quantity) && isDate(arrival.arrivalDate)).map((arrival) => ({ quantity: arrival.quantity, arrivalDate: arrival.arrivalDate })),
        horizonDays,
        targetDate: replenishmentDate
      }) : { date: null, status: 'unavailable' as const, quantityAtTarget: null };
    const projectedQuantityAtReplenishment = stockout.quantityAtTarget;
    const suggestedProduction = validPolicy && projectedQuantityAtReplenishment !== null && reorderPoint !== null && targetQuantity !== null && projectedQuantityAtReplenishment <= reorderPoint
      ? Math.max(Number(policy!.minProduction), roundedUp(Math.max(0, targetQuantity - projectedQuantityAtReplenishment), Number(policy!.multiple))) : 0;
    const blocked = sourceErrors || reasons.some((reason) => reason !== '最近连续的已确认销售出库样本不足。');
    const emergencyStockout = stockout.status === 'projected' && stockout.date !== null && replenishmentDate !== null && stockout.date < replenishmentDate;
    if (emergencyStockout) reasons.push(`预计在补货到达前于 ${stockout.date} 断货，常规生产无法覆盖该缺口。`);
    const status = blocked ? 'blocked' : emergencyStockout ? 'emergency_stockout' : (reasons.length ? 'insufficient' : 'ready');
    const expectedCoverageDays = stockout.status === 'projected' && stockout.date ? daysBetween(asOfDate, stockout.date) : stockout.status === 'not_in_horizon' ? horizonDays : null;
    const projectedStockoutDate = stockout.date;
    const suggestedStartDate = projectedStockoutDate && replenishmentDays !== null
      ? (projectedStockoutDate <= replenishmentDate! ? asOfDate : addDays(projectedStockoutDate, -replenishmentDays)) : null;
    forecasts.push({ productId: productId!, productName: product?.name ?? null, warehouseId: warehouseId!, status, reliable: (status === 'ready' || status === 'emergency_stockout') && issues.length === 0, averageDailyDemand, availableQuantity, arrivalsBeforeReplenishment: arrivals, reorderPoint, suggestedProduction: status === 'blocked' || status === 'insufficient' ? null : suggestedProduction, expectedCoverageDays, projectedStockoutDate, projectedStockoutStatus: stockout.status, replenishmentDate, projectedQuantityAtReplenishment, suggestedStartDate, calculationBasis: averageDailyDemand === null ? 'unavailable' : 'confirmed_sales_outbound_daily_average', demandPeriodCount: contiguous.length, demandDays, reasons });
  }

  const inventoryTotals = new Map<string, number>();
  let unknownInventoryValueCount = 0;
  for (const batch of evaluatedBatches) {
    const currency = batch.currency?.trim();
    if (batch.inventoryValue === null || !currency) {
      unknownInventoryValueCount += 1;
      continue;
    }
    inventoryTotals.set(currency, (inventoryTotals.get(currency) ?? 0) + batch.inventoryValue);
  }

  return {
    periods: evaluatedPeriods,
    batches: evaluatedBatches,
    alerts,
    forecasts,
    summary: {
      warehouseCount: input.warehouses.length,
      goodCount: input.goods.length,
      batchCount: input.batches.length,
      confirmedPeriodCount: input.periods.filter((period) => period.confirmed).length,
      alertCount: alerts.length,
      readyForecastCount: forecasts.filter((forecast) => forecast.status === 'ready').length,
      inventoryValueByCurrency: [...inventoryTotals.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([currency, total]) => ({ currency, total })),
      unknownInventoryValueCount
    },
    issues,
    reliable: issues.length === 0
  };
}
