import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../client';
import { getRefundWorkbenchSummary } from './salesRefunds';

const originalFetch = globalThis.fetch;

describe('sales refund summary API adapter', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://sales.test/api' });
    clearApiGetCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    clearApiGetCache();
  });

  it('forwards the workbench filters but never table pagination', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ data: { totalOrders: 2, pendingOrders: 1, confirmedOrders: 1, reversedOrders: 0, draftOrders: 0, noRefundOrders: 0, amountMasked: true } }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })) as typeof fetch;

    const response = await getRefundWorkbenchSummary({ page: 3, pageSize: 20, month: '2026-07', platform: '天猫', refundStatus: 'pending' });

    expect(response.data).toMatchObject({ totalOrders: 2, pendingOrders: 1, amountMasked: true });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://sales.test/api/refund-workbench/summary?month=2026-07&platform=%E5%A4%A9%E7%8C%AB&refundStatus=pending',
      expect.anything()
    );
  });
});
