import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const indexHtml = readFileSync(join(__dirname, '..', '..', 'index.html'), 'utf8');

function browserTitle() {
  return indexHtml.match(/<title>([^<]+)<\/title>/)?.[1] ?? '';
}

function faviconSvg() {
  const encodedSvg = indexHtml.match(/<link rel="icon" href="data:image\/svg\+xml,([^"]+)"/)?.[1] ?? '';

  return decodeURIComponent(encodedSvg);
}

describe('browser shell branding', () => {
  it('uses Cogentia as the concise browser title', () => {
    expect(browserTitle()).toBe('Cogentia');
  });

  it('uses a C glyph for the browser favicon logo', () => {
    expect(faviconSvg()).toContain('>C<');
  });
});
