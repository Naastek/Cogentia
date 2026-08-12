import { readFileSync } from 'node:fs';

function cssRule(selector: string) {
  const css = readFileSync('src/design-system/styles.css', 'utf8');
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.match(new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

describe('SegmentedControl geometry', () => {
  it('uses the next smaller radius for items inset inside the track', () => {
    expect(cssRule('.ds-segmented-control')).toContain('border-radius: var(--radius-md)');
    expect(cssRule('.ds-segmented-control__item')).toContain('border-radius: var(--radius-sm)');
  });
});
