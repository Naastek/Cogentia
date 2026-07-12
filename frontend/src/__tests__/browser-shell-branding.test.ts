import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const indexHtml = readFileSync(join(__dirname, '..', '..', 'index.html'), 'utf8');

function browserTitle() {
  return indexHtml.match(/<title>([^<]+)<\/title>/)?.[1] ?? '';
}

function faviconHref() {
  return indexHtml.match(/<link rel="icon"[^>]+href="([^"]+)"/)?.[1] ?? '';
}

describe('browser shell branding', () => {
  it('uses Cogentia as the concise browser title', () => {
    expect(browserTitle()).toBe('Cogentia');
  });

  it('uses the product logo asset for the browser favicon', () => {
    expect(faviconHref()).toBe('/src/assets/cogentia-logo.png');
  });
});
