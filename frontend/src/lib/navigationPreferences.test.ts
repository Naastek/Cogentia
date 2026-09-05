import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadNavigationPreferences, rememberNavigationPage, saveNavigationPreferences } from './navigationPreferences';

afterEach(() => vi.unstubAllGlobals());

describe('navigation preference identifiers', () => {
  function storage() {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
    return values;
  }
  it('keeps accounts separate, removes duplicate history and stores route IDs only', () => {
    const values = storage();
    saveNavigationPreferences('one', { recent: ['sales:sales-volume', 'https://bad.example', 'Bearer token'], pinned: ['product:products'] });
    rememberNavigationPage('one', 'content:content-overview');
    rememberNavigationPage('one', 'sales:sales-volume');
    expect(loadNavigationPreferences('one')).toEqual({ recent: ['sales:sales-volume', 'content:content-overview'], pinned: ['product:products'] });
    expect(loadNavigationPreferences('two')).toEqual({ recent: [], pinned: [] });
    expect([...values.values()].join('')).not.toContain('Bearer');
  });
  it('recovers from invalid or unavailable browser preferences', () => {
    const values = storage();
    values.set('cogentia.navigation.v1:one', '{broken');
    expect(loadNavigationPreferences('one')).toEqual({ recent: [], pinned: [] });
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(rememberNavigationPage('one', 'product:products').recent).toEqual(['product:products']);
  });
});
