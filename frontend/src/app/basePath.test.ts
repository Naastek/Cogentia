import { describe, expect, it } from 'vitest';
import { normalizeBasePath, stripAppBasePath, toAppHistoryPath, withAppBasePath } from './basePath';

describe('base path helpers', () => {
  it('normalizes empty and root base paths to root deployment behavior', () => {
    expect(normalizeBasePath(undefined)).toBe('');
    expect(normalizeBasePath('')).toBe('');
    expect(normalizeBasePath('/')).toBe('');
  });

  it('adds and strips a subpath base for shared-origin deployment', () => {
    expect(normalizeBasePath('app-one/')).toBe('/app-one');
    expect(stripAppBasePath('/app-one/products', '/app-one')).toBe('/products');
    expect(stripAppBasePath('/app-one', '/app-one')).toBe('/');
    expect(withAppBasePath('/products', '/app-one')).toBe('/app-one/products');
    expect(withAppBasePath('/', '/app-one')).toBe('/app-one/');
  });

  it('does not strip unrelated shared-origin paths', () => {
    expect(stripAppBasePath('/other-app/products', '/app-one')).toBe('/other-app/products');
    expect(stripAppBasePath('/other-api/catalog', '/app-one')).toBe('/other-api/catalog');
  });

  it('keeps runtime navigation inside the configured app base path', () => {
    expect(toAppHistoryPath('/products', '/app-one')).toBe('/app-one/products');
    expect(toAppHistoryPath('/app-one/products', '/app-one')).toBe('/app-one/products');
    expect(toAppHistoryPath('/', '/app-one')).toBe('/app-one/');
  });
});
