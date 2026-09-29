import { describe, expect, it } from 'vitest';
import { evaluateSupplyChain } from '../src/workflows/supplyChain/engine.js';
import { mapSupplyChainSource } from '../src/workflows/supplyChain/sourceMapping.js';
import type { SupplyChainInput } from '../src/workflows/supplyChain/model.js';

function input(): SupplyChainInput {
  return {
    warehouses: [{ id: 'WH-1', name: '一号仓', frequency: 'week', status: '启用' }],
    products: [{ id: 'P-1', code: 'P-001', name: '燕麦粉', unit: '件' }],
    goods: [{ id: 'G-1', code: 'SKU-SET', name: '组合装', unit: '件', components: [{ productId: 'P-1', quantity: 2 }] }],
    batches: [{ id: 'B-1', sourceRecordId: 'recBatch', warehouseId: 'WH-1', goodsCode: 'SKU-SET', batchNo: 'LOT-01', productionDate: '2026-06-01', expiryDate: '2026-12-01', unitValue: null, status: '启用' }],
    periods: [
      { id: 'R-1', batchId: 'B-1', startDate: '2026-10-01', endDate: '2026-10-07', opening: 20, inbound: 0, salesOutbound: 5, otherOutbound: 0, adjustment: 0, closing: 15, confirmed: true },
      { id: 'R-2', batchId: 'B-1', startDate: '2026-10-08', endDate: '2026-10-14', opening: 15, inbound: 0, salesOutbound: 5, otherOutbound: 0, adjustment: 0, closing: 10, confirmed: true }
    ],
    policies: [{ productId: 'P-1', leadDays: 3, transportDays: 2, safetyDays: 2, targetDays: 14, minProduction: 10, multiple: 10 }],
    arrivals: []
  };
}

describe('supply-chain engine', () => {
  it('expands confirmed sales through the combination, excludes expired stock, and returns a transparent production recommendation', () => {
    const result = evaluateSupplyChain(input(), { asOfDate: '2026-10-14' });

    expect(result.issues).toEqual([]);
    expect(result.alerts).toEqual([expect.objectContaining({ batchId: 'B-1', level: 'two_thirds' })]);
    expect(result.forecasts).toEqual([expect.objectContaining({
      productId: 'P-1', warehouseId: 'WH-1', status: 'ready', reliable: true,
      averageDailyDemand: 20 / 14, availableQuantity: 20, reorderPoint: 20 / 14 * 7,
      suggestedProduction: 0, expectedCoverageDays: 14, projectedStockoutDate: '2026-10-28',
      projectedStockoutStatus: 'projected', replenishmentDate: '2026-10-19', suggestedStartDate: '2026-10-23', calculationBasis: 'confirmed_sales_outbound_daily_average',
      demandPeriodCount: 2, demandDays: 14
    })]);
  });

  it('retains null values and fails closed for a missing interval, unconfirmed period, and non-reconciled closing', () => {
    const unsafe = input();
    unsafe.periods = [
      unsafe.periods[0]!,
      { ...unsafe.periods[1]!, id: 'R-2', startDate: '2026-10-15', endDate: '2026-10-21', opening: null, closing: null, confirmed: false }
    ];
    const result = evaluateSupplyChain(unsafe, { asOfDate: '2026-10-21' });

    expect(result.periods.find((period) => period.id === 'R-2')).toMatchObject({ opening: null, closing: null, expectedClosing: null, validForForecast: false });
    expect(result.batches[0]).toMatchObject({ latestClosing: 15, latestClosingStatus: 'stale', latestClosingDate: '2026-10-07' });
    expect(result.issues.map((entry) => entry.code)).toEqual(expect.arrayContaining(['PERIOD_MISSING', 'PERIOD_UNCONFIRMED']));
    expect(result.reliable).toBe(false);
    expect(result.forecasts[0]).toMatchObject({ status: 'blocked', reliable: false, suggestedProduction: null });
  });

  it('uses valid custom shelf-life thresholds and excludes frozen arrivals from coverage', () => {
    const configured = input();
    configured.policies[0]!.thresholds = [0.75, 0.8, 0.9];
    configured.arrivals = [{ id: 'A-1', productId: 'P-1', warehouseId: 'WH-1', quantity: 99, arrivalDate: '2026-10-15', status: '冻结' }];
    const result = evaluateSupplyChain(configured, { asOfDate: '2026-10-14' });

    expect(result.alerts).toEqual([]);
    expect(result.forecasts[0]).toMatchObject({ arrivalsBeforeReplenishment: 0, availableQuantity: 20 });
  });

  it('does not let a later confirmed arrival hide a stockout today and keeps batch value separate by currency', () => {
    const valued = input();
    valued.batches[0]!.unitValue = 3;
    valued.batches[0]!.currency = 'CNY';
    const valuedResult = evaluateSupplyChain(valued, { asOfDate: '2026-10-14' });
    expect(valuedResult.batches[0]).toMatchObject({ latestClosing: 10, inventoryValue: 30 });
    expect(valuedResult.summary).toMatchObject({ inventoryValueByCurrency: [{ currency: 'CNY', total: 30 }], unknownInventoryValueCount: 0 });

    const zeroStock = input();
    zeroStock.batches[0]!.unitValue = 3;
    zeroStock.batches[0]!.currency = 'CNY';
    zeroStock.periods[1] = { ...zeroStock.periods[1]!, otherOutbound: 10, closing: 0 };
    zeroStock.arrivals = [{ id: 'A-1', productId: 'P-1', warehouseId: 'WH-1', quantity: 10, arrivalDate: '2026-10-19', status: '已确认' }];
    const result = evaluateSupplyChain(zeroStock, { asOfDate: '2026-10-14' });

    expect(result.batches[0]).toMatchObject({ latestClosing: 0, inventoryValue: 0 });
    expect(result.summary).toMatchObject({ inventoryValueByCurrency: [{ currency: 'CNY', total: 0 }], unknownInventoryValueCount: 0 });
    expect(result.forecasts[0]).toMatchObject({
      status: 'emergency_stockout', reliable: true, availableQuantity: 0, arrivalsBeforeReplenishment: 10,
      projectedStockoutDate: '2026-10-14', projectedStockoutStatus: 'projected', replenishmentDate: '2026-10-19',
      projectedQuantityAtReplenishment: 60 / 7, suggestedProduction: 20, suggestedStartDate: '2026-10-14'
    });
    expect(result.forecasts[0]?.reasons).toContain('预计在补货到达前于 2026-10-14 断货，常规生产无法覆盖该缺口。');
  });

  it('blocks a forecast when the only snapshot is beyond its warehouse freshness window or a status is unknown', () => {
    const stale = input();
    const oldResult = evaluateSupplyChain(stale, { asOfDate: '2026-10-30' });
    expect(oldResult.batches[0]).toMatchObject({ latestClosingStatus: 'stale' });
    expect(oldResult.forecasts[0]).toMatchObject({ status: 'blocked', suggestedProduction: null });

    stale.batches[0]!.status = '未知';
    const unknownStatus = evaluateSupplyChain(stale, { asOfDate: '2026-10-14' });
    expect(unknownStatus.issues.map((entry) => entry.code)).toContain('BATCH_STATUS_INVALID');
    expect(unknownStatus.forecasts[0]).toMatchObject({ status: 'blocked', reliable: false });
  });

  it('keeps inactive warehouses in history while excluding their inventory value, alerts, and forecasts', () => {
    const inactive = input();
    inactive.warehouses[0]!.status = '停用';
    inactive.batches[0]!.unitValue = 3;
    inactive.batches[0]!.currency = 'CNY';
    const result = evaluateSupplyChain(inactive, { asOfDate: '2026-10-14' });

    expect(result.issues).toEqual([]);
    expect(result.batches[0]).toMatchObject({ latestClosing: 10, inventoryValue: null });
    expect(result.alerts).toEqual([]);
    expect(result.forecasts).toEqual([]);
  });

  it('uses the last mapped good for a duplicate code while retaining the first component quantity', () => {
    const duplicateGood = input();
    duplicateGood.goods.push({
      id: 'G-1-later', code: 'SKU-SET', name: '后写组合装', unit: '件',
      components: [{ productId: 'P-1', quantity: 3 }, { productId: 'P-1', quantity: 9 }]
    });

    const result = evaluateSupplyChain(duplicateGood, { asOfDate: '2026-10-14' });

    expect(result.forecasts[0]).toMatchObject({
      availableQuantity: 30,
      averageDailyDemand: 30 / 14,
      suggestedProduction: null,
      status: 'blocked'
    });
    expect(result.issues.map((entry) => entry.code)).toContain('GOOD_COMPONENT_INVALID');
  });

  it('keeps an orphan period out of forecasts even when an empty-code good exists', () => {
    const orphan = input();
    orphan.goods.push({ id: 'G-empty', code: '', name: '空编号货品', unit: '件', components: [{ productId: 'P-1', quantity: 1 }] });
    orphan.periods.push({ ...orphan.periods[0]!, id: 'R-orphan', batchId: 'B-missing' });

    expect(() => evaluateSupplyChain(orphan, { asOfDate: '2026-10-14' })).not.toThrow();
    const result = evaluateSupplyChain(orphan, { asOfDate: '2026-10-14' });

    expect(result.issues.map((entry) => entry.code)).toContain('PERIOD_BATCH_INVALID');
    expect(result.forecasts).toEqual([expect.objectContaining({
      productId: 'P-1', warehouseId: 'WH-1', status: 'blocked', reliable: false,
      averageDailyDemand: 20 / 14, availableQuantity: 20
    })]);
  });

  it('preserves split lookup behavior for warehouse and product ids containing delimiters', () => {
    const delimiterIds = {
      warehouses: [
        { id: 'W::P', name: '分隔符仓库', frequency: 'week' as const, status: '启用' },
        { id: 'W', name: '拆分后仓库', frequency: 'week' as const, status: '启用' }
      ],
      products: [
        { id: 'P::H', code: 'P-H', name: '分隔符产品', unit: '件' },
        { id: 'P', code: 'P', name: '拆分后产品', unit: '件' }
      ],
      goods: [
        { id: 'G-delimiter', code: 'G-delimiter', name: '分隔符货品', unit: '件', components: [{ productId: 'P::H', quantity: 1 }] },
        { id: 'G-plain', code: 'G-plain', name: '拆分后货品', unit: '件', components: [{ productId: 'P', quantity: 1 }] }
      ],
      batches: [
        { id: 'B-delimiter', sourceRecordId: 'R-delimiter', warehouseId: 'W::P', goodsCode: 'G-delimiter', batchNo: 'B-delimiter', productionDate: '2026-06-01', expiryDate: '2026-12-01', unitValue: null, status: '启用' },
        { id: 'B-plain', sourceRecordId: 'R-plain', warehouseId: 'W', goodsCode: 'G-plain', batchNo: 'B-plain', productionDate: '2026-06-01', expiryDate: '2026-12-01', unitValue: null, status: '启用' }
      ],
      periods: [
        { id: 'R-plain-1', batchId: 'B-plain', startDate: '2026-10-01', endDate: '2026-10-07', opening: 20, inbound: 0, salesOutbound: 5, otherOutbound: 0, adjustment: 0, closing: 15, confirmed: true },
        { id: 'R-plain-2', batchId: 'B-plain', startDate: '2026-10-08', endDate: '2026-10-14', opening: 15, inbound: 0, salesOutbound: 5, otherOutbound: 0, adjustment: 0, closing: 10, confirmed: true }
      ],
      policies: [{ productId: 'P', leadDays: 3, transportDays: 2, safetyDays: 2, targetDays: 14, minProduction: 10, multiple: 10 }],
      arrivals: []
    } satisfies SupplyChainInput;

    const result = evaluateSupplyChain(delimiterIds, { asOfDate: '2026-10-14' });
    const splitForecasts = result.forecasts.filter((forecast) => forecast.warehouseId === 'W' && forecast.productId === 'P');

    expect(result.issues).toEqual([]);
    expect(splitForecasts).toHaveLength(3);
    expect(splitForecasts).toEqual(Array.from({ length: 3 }, () => expect.objectContaining({
      status: 'ready', reliable: true, averageDailyDemand: 10 / 14, availableQuantity: 10,
      replenishmentDate: '2026-10-19', productId: 'P', warehouseId: 'W'
    })));
  });

  it('maps field ids and v1 link values without guessing unknown goods or product codes', () => {
    const mapped = mapSupplyChainSource({
      warehouseRecords: [{ record_id: 'recWarehouse', fields: { fCode: 'WH-1', fName: '一号仓', fFrequency: { text: '每周' }, fStatus: { text: '启用' } } }],
      batchRecords: [{ record_id: 'recBatch', fields: { fBatch: 'LOT-01', fWarehouse: { record_ids: ['recWarehouse'] }, fGoods: 'UNKNOWN', fProduction: '2026-06-01', fExpiry: '2026-12-01', fStatus: '启用' } }],
      periodRecords: [{ record_id: 'recPeriod', fields: { fPeriodBatch: [{ id: 'recBatch' }], fStart: '2026-10-01', fEnd: '2026-10-07', fOpening: 1, fInbound: 0, fSales: 0, fOther: 0, fAdjustment: 0, fClosing: 1, fConfirmed: true } }],
      policyRecords: [{ record_id: 'recPolicy', fields: { fProduct: 'UNKNOWN', fLead: 1, fTransport: 1, fSafety: 1, fTarget: 7, fMinimum: 1, fMultiple: 1, fThresholds: 'not-a-number' } }],
      arrivalRecords: [],
      goods: [{ id: 'G-1', code: 'SKU-SET', name: '组合装', unit: '件', components: [{ productId: 'P-1', quantity: 1 }] }],
      products: [{ id: 'P-1', code: 'P-001', name: '燕麦粉', unit: '件' }],
      fields: {
        warehouseCode: 'fCode', warehouseName: 'fName', frequency: 'fFrequency', status: 'fStatus',
        batchNo: 'fBatch', batchWarehouse: 'fWarehouse', batchGoodsCode: 'fGoods', productionDate: 'fProduction', expiryDate: 'fExpiry',
        periodBatch: 'fPeriodBatch', periodStart: 'fStart', periodEnd: 'fEnd', opening: 'fOpening', inbound: 'fInbound', salesOutbound: 'fSales', otherOutbound: 'fOther', adjustment: 'fAdjustment', closing: 'fClosing', confirmed: 'fConfirmed',
        policyProductCode: 'fProduct', leadDays: 'fLead', transportDays: 'fTransport', safetyDays: 'fSafety', targetDays: 'fTarget', minProduction: 'fMinimum', multiple: 'fMultiple', thresholds: 'fThresholds'
      }
    });

    expect(mapped.input.warehouses).toEqual([expect.objectContaining({ id: 'WH-1', frequency: 'week' })]);
    expect(mapped.input.batches[0]).toMatchObject({ id: 'recBatch', sourceRecordId: 'recBatch', warehouseId: 'WH-1', goodsCode: 'UNKNOWN' });
    expect(mapped.input.periods[0]).toMatchObject({ batchId: 'recBatch', opening: 1, inbound: 0, confirmed: true });
    expect(mapped.issues.map((entry) => entry.code)).toEqual(expect.arrayContaining(['SOURCE_GOODS_UNKNOWN', 'SOURCE_PRODUCT_UNKNOWN', 'SOURCE_THRESHOLDS_INVALID']));
  });

  it('does not turn empty or malformed source numbers into zero and keeps Bitable timestamps in Beijing dates', () => {
    const mapped = mapSupplyChainSource({
      warehouseRecords: [{ record_id: 'recWarehouse', fields: { 仓库编号: 'WH-1', 仓库名称: '一号仓', 填报频率: '每日', 状态: '启用' } }],
      batchRecords: [{ record_id: 'recBatch', fields: { 批次编号: 'LOT-01', 仓库: { record_id: 'recWarehouse' }, 货品编号: 'SKU-SET', 生产日期: '1780243200000', 到期日期: '1795910400000', 单位货值: [], 状态: '启用' } }],
      periodRecords: [], policyRecords: [], arrivalRecords: [],
      goods: [{ id: 'G-1', code: 'SKU-SET', name: '组合装', unit: '件', components: [{ productId: 'P-1', quantity: 1 }] }],
      products: [{ id: 'P-1', code: 'P-001', name: '燕麦粉', unit: '件' }]
    });

    expect(mapped.input.batches[0]).toMatchObject({ productionDate: '2026-06-01', expiryDate: '2026-11-29', unitValue: null });
    expect(mapped.issues.map((entry) => entry.code)).toContain('SOURCE_NUMBER_INVALID');
  });
});
