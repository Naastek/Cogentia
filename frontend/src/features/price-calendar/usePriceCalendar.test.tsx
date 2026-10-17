import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notification } from '@ds';
import { ApiError } from '../../api/client';
import * as api from '../../api/services/priceCalendar';
import { usePriceCalendar } from './usePriceCalendar';
vi.mock('../../api/services/priceCalendar', () => ({ getCalendarCatalog: vi.fn(), getCalendarDocument: vi.fn(), previewCalendar: vi.fn(), saveCalendarDocument: vi.fn() }));
const plan: api.CalendarPlan = { listings: [{ id: 'l', productId: 'p', from: '2026-10-01', to: '2026-10-31', priceCents: 10000 }], rules: [] };
const document: api.CalendarDocument = { shopId: 's', version: 2, plan, updatedAt: null, lockedMonths: [], archived: false };
const catalog: api.CalendarCatalog = { products: [{ id: 'p', code: 'p', name: '合成产品', specification: '', brand: '', status: '启用' }], shops: [{ id: 's', platform: '天猫', name: '合成店铺', status: '启用' }] };
const range = { from: '2026-10-01', to: '2026-10-02' };
const response = <T,>(data: T) => ({ data });
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const calculation: api.CalendarCalculation = { listingCents: 10000, priceCents: 10000, steps: [], error: null };
const day = (date: string): api.CalendarDay => ({ date, scenarios: { regular: calculation, new: calculation, returning: calculation } });
describe('price calendar asynchronous state', () => {
  beforeEach(() => {
    vi.mocked(api.getCalendarCatalog).mockResolvedValue(response(catalog));
    vi.mocked(api.getCalendarDocument).mockResolvedValue(response(document));
    vi.mocked(api.previewCalendar).mockResolvedValue(response({ days: [] }));
    vi.spyOn(notification, 'error');
  });
  afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); });
  it('ignores an older catalog failure after a newer load succeeds', async () => {
    const first = deferred<ReturnType<typeof response<api.CalendarCatalog>>>();
    vi.mocked(api.getCalendarCatalog).mockReturnValueOnce(first.promise);
    const { result } = renderHook(() => usePriceCalendar(true, range));
    await act(async () => { await result.current.load(); });
    await act(async () => { first.reject(new Error('old failure')); });
    expect(result.current.loadError).toBeNull();
    expect(result.current.catalog).toEqual(catalog);
    expect(result.current.loading).toBe(false);
  });
  it('ignores out-of-order previews and recovers from a current failure', async () => {
    const first = deferred<ReturnType<typeof response<{ days: api.CalendarDay[] }>>>();
    const second = deferred<ReturnType<typeof response<{ days: api.CalendarDay[] }>>>();
    vi.mocked(api.previewCalendar).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook(({ to }) => usePriceCalendar(true, { ...range, to }), { initialProps: { to: range.to } });
    await waitFor(() => expect(api.previewCalendar).toHaveBeenCalledTimes(1));
    rerender({ to: '2026-10-03' });
    await waitFor(() => expect(api.previewCalendar).toHaveBeenCalledTimes(2));
    await act(async () => { second.resolve(response({ days: [day('2026-10-03')] })); });
    await act(async () => { first.resolve(response({ days: [day('2026-10-01')] })); });
    expect(result.current.days[0]?.date).toBe('2026-10-03');
    vi.mocked(api.previewCalendar).mockRejectedValueOnce(new Error('failed'));
    rerender({ to: '2026-10-04' });
    await waitFor(() => expect(result.current.previewError).not.toBeNull());
    expect(result.current.days).toEqual([]);
    vi.mocked(api.previewCalendar).mockResolvedValueOnce(response({ days: [day('2026-10-05')] }));
    rerender({ to: '2026-10-05' });
    await waitFor(() => expect(result.current.days[0]?.date).toBe('2026-10-05'));
    expect(result.current.previewError).toBeNull();
    expect(result.current.previewLoading).toBe(false);
  });
  it('preserves the draft and original version after a save conflict', async () => {
    vi.mocked(api.saveCalendarDocument).mockRejectedValueOnce(new ApiError(409, 'PRICE_CALENDAR_CHANGED', 'conflict'));
    const { result } = renderHook(() => usePriceCalendar(true, range));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const draft = { ...plan, listings: [{ ...plan.listings[0]!, priceCents: 12000 }] };
    act(() => result.current.changePlan(draft));
    await act(async () => { await result.current.save(); });
    expect(result.current.plan).toEqual(draft);
    expect(result.current.document?.version).toBe(2);
    expect(result.current.dirtyShops).toEqual(['s']);
    expect(result.current.saving).toBe(false);
    expect(notification.error).toHaveBeenCalled();
  });
});
