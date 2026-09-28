import { describe, expect, it } from 'vitest';
import { evaluateSupplyChain } from '../src/workflows/supplyChain/engine.js';
import { mapSupplyChainSource } from '../src/workflows/supplyChain/sourceMapping.js';
import { createSyntheticSupplyChainLoader } from '../scripts/seed-local-supply-chain-fixture.js';

describe('local supply-chain fixture', () => {
  it('keeps the combination-good ledger continuous and exposes all requested fixture cases', async () => {
    const loader = createSyntheticSupplyChainLoader('2026-09-28');
    const pulled = await loader({} as never, {} as never);
    const mapped = mapSupplyChainSource({
      ...pulled.records,
      products: [
        { id: 'P-LOCAL-SC-BASE', code: 'SCLOCAL-BASE', name: '本地验收·供应链·基础产品', unit: '件' },
        { id: 'P-LOCAL-SC-BONUS', code: 'SCLOCAL-BONUS', name: '本地验收·供应链·组合配件', unit: '件' }
      ],
      goods: [
        { id: 'SU-LOCAL-SC-SINGLE', code: 'SCLOCAL-SINGLE', name: '本地验收·供应链·单品', unit: '件', components: [{ productId: 'P-LOCAL-SC-BASE', quantity: 1 }] },
        { id: 'SU-LOCAL-SC-COMBO', code: 'SCLOCAL-COMBO', name: '本地验收·供应链·组合装', unit: '件', components: [{ productId: 'P-LOCAL-SC-BASE', quantity: 1 }, { productId: 'P-LOCAL-SC-BONUS', quantity: 1 }] }
      ]
    });
    const evaluation = evaluateSupplyChain(mapped.input, { asOfDate: '2026-09-28' });

    expect(mapped.issues).toEqual([]);
    expect(evaluation.issues.some(issue => issue.code === 'OPENING_NOT_CONTINUOUS')).toBe(false);
    expect(evaluation.alerts.map(alert => alert.level).sort()).toEqual(['one_half', 'one_third', 'two_thirds']);
    expect(evaluation.issues).toContainEqual(expect.objectContaining({ code: 'PERIOD_UNCONFIRMED', severity: 'warning', entityId: 'recScPeriodComboUnconfirmedMissing' }));
    expect(evaluation.batches.every(batch => batch.unitValue !== null)).toBe(true);
    expect(evaluation.forecasts.some(forecast => forecast.arrivalsBeforeReplenishment !== null)).toBe(true);
  });
});
