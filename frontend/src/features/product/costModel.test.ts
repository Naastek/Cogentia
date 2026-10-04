import { describe, expect, it } from 'vitest';
import {
  calculateCostSheetRow,
  defaultCostSheetFormulas,
  evaluateCostFormula,
  type CostSheetCellInputs
} from './costModel';

describe('cost model helpers', () => {
  it('calculates factory and online costs from minimum SKU materials, quantity spec, packaging, and express cost', () => {
    const inputs: CostSheetCellInputs = {
      innerMaterialCost: '2.5',
      processingCost: '0.8',
      innerPackagingCost: '=E2*10%',
      otherCost: '=ROUND((E2+F2)*5%,2)',
      minimumUnitCost: '',
      quantitySpec: '12',
      innerBoxCost: '4',
      shippingBoxCost: '3',
      otherPackagingCost: '1.2',
      packagingCost: '',
      expressCost: '6',
      factoryCost: '',
      onlineCost: ''
    };

    const row = calculateCostSheetRow(inputs, defaultCostSheetFormulas);

    expect(row.values.innerPackagingCost).toBe(0.25);
    expect(row.values.otherCost).toBe(0.17);
    expect(row.values.minimumUnitCost).toBeCloseTo(3.72);
    expect(row.values.packagingCost).toBe(8.2);
    expect(row.values.factoryCost).toBeCloseTo(52.84);
    expect(row.values.onlineCost).toBeCloseTo(58.84);
    expect(row.status).toBe('已维护');
  });

  it('keeps cost formula precision instead of rounding intermediate totals', () => {
    const row = calculateCostSheetRow(
      {
        innerMaterialCost: '0.105',
        processingCost: '0.105',
        innerPackagingCost: '0.105',
        otherCost: '0',
        minimumUnitCost: '',
        quantitySpec: '3',
        innerBoxCost: '0.105',
        shippingBoxCost: '0.105',
        otherPackagingCost: '0.105',
        packagingCost: '',
        expressCost: '0',
        factoryCost: '',
        onlineCost: ''
      },
      defaultCostSheetFormulas
    );

    expect(row.values.minimumUnitCost).toBeCloseTo(0.315);
    expect(row.values.packagingCost).toBeCloseTo(0.315);
    expect(row.values.factoryCost).toBeCloseTo(1.26);
    expect(row.values.onlineCost).toBeCloseTo(1.26);
  });

  it('rounds only the final online cost while keeping upstream calculation precision', () => {
    const row = calculateCostSheetRow(
      {
        innerMaterialCost: '0.111',
        processingCost: '0.222',
        innerPackagingCost: '0',
        otherCost: '0',
        minimumUnitCost: '',
        quantitySpec: '3',
        innerBoxCost: '0',
        shippingBoxCost: '0',
        otherPackagingCost: '0',
        packagingCost: '',
        expressCost: '0.005',
        factoryCost: '',
        onlineCost: ''
      },
      defaultCostSheetFormulas
    );

    expect(row.values.minimumUnitCost).toBeCloseTo(0.333);
    expect(row.values.factoryCost).toBe(1);
    expect(row.values.onlineCost).toBe(1);
  });

  it('lets manually entered totals drive factory quotes when detailed lines are not filled', () => {
    const row = calculateCostSheetRow(
      {
        innerMaterialCost: '',
        processingCost: '',
        innerPackagingCost: '',
        otherCost: '',
        minimumUnitCost: '6',
        quantitySpec: '10',
        innerBoxCost: '',
        shippingBoxCost: '',
        otherPackagingCost: '',
        packagingCost: '8',
        expressCost: '12',
        factoryCost: '88',
        onlineCost: ''
      },
      defaultCostSheetFormulas
    );

    expect(row.values.factoryCost).toBe(88);
    expect(row.values.onlineCost).toBe(100);
    expect(row.status).toBe('已维护');
  });

  it('applies rowless column formulas to the current sheet row', () => {
    expect(defaultCostSheetFormulas.packagingCost).toBe('=K+L+M');

    const row = calculateCostSheetRow(
      {
        innerMaterialCost: '2',
        processingCost: '3',
        innerPackagingCost: '4',
        otherCost: '1',
        minimumUnitCost: '',
        quantitySpec: '5',
        innerBoxCost: '6',
        shippingBoxCost: '7',
        otherPackagingCost: '8',
        packagingCost: '',
        expressCost: '9',
        factoryCost: '',
        onlineCost: ''
      },
      {
        minimumUnitCost: '=E+F+G+H',
        packagingCost: '=K+L+M',
        factoryCost: '=I*J+N',
        onlineCost: '=P+O'
      }
    );

    expect(row.values.minimumUnitCost).toBe(10);
    expect(row.values.packagingCost).toBe(21);
    expect(row.values.factoryCost).toBe(71);
    expect(row.values.onlineCost).toBe(80);
  });

  it('can calculate from only total minimum unit cost, quantity spec, and total packaging cost', () => {
    const row = calculateCostSheetRow(
      {
        innerMaterialCost: '',
        processingCost: '',
        innerPackagingCost: '',
        otherCost: '',
        minimumUnitCost: '6',
        quantitySpec: '10',
        innerBoxCost: '',
        shippingBoxCost: '',
        otherPackagingCost: '',
        packagingCost: '8',
        expressCost: '12',
        factoryCost: '',
        onlineCost: ''
      },
      defaultCostSheetFormulas
    );

    expect(row.values.factoryCost).toBe(68);
    expect(row.values.onlineCost).toBe(80);
    expect(row.status).toBe('已维护');
  });

  it('evaluates pure arithmetic and same-row cell references', () => {
    expect(evaluateCostFormula('1+2*3', {})).toBe(7);
    expect(evaluateCostFormula('=ROUND(E2/F2,2)', { E: 10, F: 4 })).toBe(2.5);
    expect(evaluateCostFormula('=E2+M2', { E: 3, M: 7 })).toBe(10);
  });

  it('keeps price-sheet bare inputs to numbers and percentages while sharing formula parsing', () => {
    const priceSheet = { bareInput: 'literal' as const };

    expect(evaluateCostFormula('', {}, priceSheet)).toBeNull();
    expect(evaluateCostFormula('128', {}, priceSheet)).toBe(128);
    expect(evaluateCostFormula('18%', {}, priceSheet)).toBeCloseTo(0.18);
    expect(evaluateCostFormula('1+2*3', {}, priceSheet)).toBeNull();
    expect(evaluateCostFormula('=ROUND(E2/F2,2)', { E: 10, F: 4 }, priceSheet)).toBe(2.5);
    expect(evaluateCostFormula('=E2+M2', { E: 3, M: 7 }, priceSheet)).toBe(10);
  });

  it('rejects non-arithmetic formula input instead of executing JavaScript', () => {
    expect(evaluateCostFormula('=globalThis.__costModelInjected = 1', {})).toBeNull();
    expect(evaluateCostFormula('globalThis.__costModelInjected = 1', {}, { bareInput: 'literal' })).toBeNull();
    expect((globalThis as { __costModelInjected?: number }).__costModelInjected).toBeUndefined();
  });
});
