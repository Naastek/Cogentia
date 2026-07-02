import { describe, expect, it, vi } from 'vitest';
import {
  buildTabsUrlStateProps,
  readDrawerUrlState,
  readFilterUrlState,
  readPageUrlState,
  readSortUrlState,
  readTabUrlState,
  replaceDrawerUrlState,
  replaceFilterUrlState,
  replacePageUrlState,
  replaceSortUrlState,
  replaceTabUrlState
} from '@lib/url-state';

describe('url state helpers', () => {
  it('reads and writes tab state and exposes Tabs syncUrl props', () => {
    window.history.replaceState({}, '', '/products?tab=history');

    expect(
      readTabUrlState({
        allowedTabs: ['overview', 'history'] as const,
        fallback: 'overview'
      })
    ).toBe('history');

    const setActive = vi.fn();
    const tabsProps = buildTabsUrlStateProps({
      active: 'overview',
      allowedTabs: ['overview', 'history'] as const,
      fallback: 'overview',
      setActive
    });

    expect(tabsProps.syncUrl).toBe(true);

    tabsProps.onChange('history');

    expect(setActive).toHaveBeenCalledWith('history');
    expect(window.location.search).toBe('?tab=history');

    replaceTabUrlState('invalid', {
      allowedTabs: ['overview', 'history'] as const,
      fallback: 'overview'
    });

    expect(window.location.search).toBe('?tab=overview');
  });

  it('round-trips filters with strings arrays and booleans', () => {
    const schema = {
      channel: 'multi',
      featured: 'boolean',
      keyword: 'string',
      status: 'string'
    } as const;

    replaceFilterUrlState(
      {
        channel: ['online', 'offline'],
        featured: true,
        keyword: '豆乳',
        status: 'active'
      },
      { schema }
    );

    const params = new URLSearchParams(window.location.search);
    expect(params.get('filter.keyword')).toBe('豆乳');
    expect(params.getAll('filter.channel')).toEqual(['online', 'offline']);
    expect(params.get('filter.featured')).toBe('true');

    expect(readFilterUrlState({ schema })).toEqual({
      channel: ['online', 'offline'],
      featured: true,
      keyword: '豆乳',
      status: 'active'
    });
  });

  it('round-trips sort state and clears malformed values', () => {
    replaceSortUrlState({ direction: 'desc', field: 'createdAt' });
    expect(readSortUrlState()).toEqual({ direction: 'desc', field: 'createdAt' });

    window.history.replaceState({}, '', '/products?sort=broken-value');

    expect(readSortUrlState()).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('round-trips page state and normalizes invalid pages', () => {
    replacePageUrlState(4);
    expect(readPageUrlState()).toBe(4);

    replacePageUrlState(1);
    expect(window.location.search).toBe('');

    window.history.replaceState({}, '', '/products?page=-2');

    expect(readPageUrlState()).toBe(1);
    expect(window.location.search).toBe('');
  });

  it('round-trips drawer deep links and clears them', () => {
    replaceDrawerUrlState({ entityId: 'SKU-001', kind: 'price-system' });

    expect(readDrawerUrlState()).toEqual({
      entityId: 'SKU-001',
      kind: 'price-system'
    });

    const params = new URLSearchParams(window.location.search);
    expect(params.get('drawer')).toBe('price-system');
    expect(params.get('drawerId')).toBe('SKU-001');

    replaceDrawerUrlState(null);

    expect(readDrawerUrlState()).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('preserves hash fragments when replacing or cleaning query state', () => {
    window.history.replaceState({}, '', '/products#pricing');

    replaceTabUrlState('history', {
      allowedTabs: ['overview', 'history'] as const,
      fallback: 'overview'
    });

    expect(window.location.search).toBe('?tab=history');
    expect(window.location.hash).toBe('#pricing');

    window.history.replaceState({}, '', '/products?sort=broken-value#quote-table');

    expect(readSortUrlState()).toBeNull();
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#quote-table');
  });
});
