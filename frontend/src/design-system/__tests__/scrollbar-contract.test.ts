import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('hides both native scrollbar axes, including the mirrored table rail', () => {
  const css = readFileSync('src/design-system/styles.css', 'utf8');
  expect(css).toMatch(/\.ds-scrollarea\s*\{[^}]*scrollbar-width:\s*none/);
  expect(css).not.toMatch(/scrollbar-width:\s*(auto|thin)/);
  expect(css).not.toContain('scrollbar-gutter: stable');
});
