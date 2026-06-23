import { describe, expect, it } from 'vitest';
import { normalizeBasePath, stripAppBasePath, toAppHistoryPath, withAppBasePath } from './basePath';

describe('base path helpers', () => {
  it('normalizes empty and root base paths to root deployment behavior', () => {
    expect(normalizeBasePath(undefined)).toBe('');
    expect(normalizeBasePath('')).toBe('');
    expect(normalizeBasePath('/')).toBe('');
  });

  it('adds and strips a subpath base for shared-origin deployment', () => {
    expect(normalizeBasePath('cogentia/')).toBe('/cogentia');
    expect(stripAppBasePath('/cogentia/products', '/cogentia')).toBe('/products');
    expect(stripAppBasePath('/cogentia', '/cogentia')).toBe('/');
    expect(withAppBasePath('/products', '/cogentia')).toBe('/cogentia/products');
    expect(withAppBasePath('/', '/cogentia')).toBe('/cogentia/');
  });

  it('does not strip unrelated shared-origin paths', () => {
    expect(stripAppBasePath('/stoka/products', '/cogentia')).toBe('/stoka/products');
    expect(stripAppBasePath('/hwsc/api/catalog', '/cogentia')).toBe('/hwsc/api/catalog');
  });

  it('keeps runtime navigation inside the configured app base path', () => {
    expect(toAppHistoryPath('/products', '/cogentia')).toBe('/cogentia/products');
    expect(toAppHistoryPath('/cogentia/products', '/cogentia')).toBe('/cogentia/products');
    expect(toAppHistoryPath('/', '/cogentia')).toBe('/cogentia/');
  });
});
