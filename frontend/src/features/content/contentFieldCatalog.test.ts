import { describe, expect, it } from 'vitest';
import { activeContentFieldCatalog, contentFieldCatalog, contentFieldSummary, pendingContentFieldCatalog } from './contentFieldCatalog';

describe('content field catalog', () => {
  it('keeps metrics that need sample definitions out of the active table contract', () => {
    expect(pendingContentFieldCatalog.map((field) => field.key)).toEqual([
      'completionRate',
      'threeSecondRetentionRate',
      'averageWatchSeconds'
    ]);
    expect(activeContentFieldCatalog.map((field) => field.key)).not.toContain('threeSecondRetentionRate');
  });

  it('records non-additive and permission-protected semantics explicitly', () => {
    expect(contentFieldCatalog.find((field) => field.key === 'labels')).toMatchObject({ aggregation: 'not_additive' });
    expect(contentFieldCatalog.find((field) => field.key === 'paymentRoi')).toMatchObject({ status: 'permission_protected', aggregation: 'ratio_of_sums' });
    expect(contentFieldSummary('content')).toEqual({ group: 'content', label: '内容属性', supported: 9, pending: 0 });
    expect(contentFieldSummary('organic')).toEqual({ group: 'organic', label: '自然表现', supported: 4, pending: 3 });
    expect(activeContentFieldCatalog.map((field) => field.key)).toEqual(expect.arrayContaining([
      'title', 'accountName', 'productName', 'promotionScenes', 'labels', 'ownerName', 'reviewStatus', 'promotionStatus', 'publishedAt',
      'views', 'likes', 'comments', 'shares', 'adSpendCents', 'paymentCents', 'paymentRoi', 'sourceKinds', 'identityStatus', 'updatedAt'
    ]));
  });
});
