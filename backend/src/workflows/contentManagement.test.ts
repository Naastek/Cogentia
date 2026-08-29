import { describe, expect, it } from 'vitest';
import { contentPaymentRoi, contentSources, normalizeContentFilters } from './contentManagement.js';

describe('内容管理平台支付 ROI', () => {
  it('uses attributed payment divided by ad spend and remains null without spend', () => {
    expect(contentPaymentRoi(10_000, 23_450)).toBe(2.345);
    expect(contentPaymentRoi(0, 23_450)).toBeNull();
  });

  it('does not imply unconfigured platform connectors are live', () => {
    expect(contentSources.filter((source) => source.key !== 'manual').every((source) => source.status === 'not_configured')).toBe(true);
  });

  it('accepts repeated, plural and alias multi-select query inputs', () => {
    expect(normalizeContentFilters({ accountId: ['a-1', 'a-2'], productIds: 'p-1,p-2', scene: ['s-1', 's-2'], label: 'l-1', ownership: 'self_operated,selected_alliance', search: '奶酪', dateFrom: '2026-08-01', dateTo: '2026-08-31' })).toMatchObject({
      accountId: ['a-1', 'a-2'], productId: ['p-1', 'p-2'], promotionSceneId: ['s-1', 's-2'], labelId: ['l-1'], ownershipType: ['self_operated', 'selected_alliance'], keyword: ['奶酪'], publishedFrom: ['2026-08-01'], publishedTo: ['2026-08-31']
    });
  });
});
