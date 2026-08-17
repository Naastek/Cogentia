import { readFileSync } from 'node:fs';

function cssRule(selector: string) {
  const css = readFileSync('src/design-system/styles.css', 'utf8');
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.match(new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

function cssRules(selector: string) {
  const css = readFileSync('src/design-system/styles.css', 'utf8');
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`, 'g'))].map((match) => match[1]);
}

describe('SegmentedControl geometry', () => {
  it('uses pill geometry for the track, sliding indicator, and options', () => {
    expect(cssRule('.ds-segmented-control')).toContain('border-radius: var(--radius-pill)');
    expect(cssRule('.ds-segmented-control__indicator')).toContain('border-radius: var(--radius-pill)');
    expect(cssRule('.ds-segmented-control__indicator')).toContain('transform: translateX(calc(var(--ds-segmented-index, 0) * 100%))');
    expect(cssRule('.ds-segmented-control__item')).toContain('border-radius: var(--radius-pill)');
  });

  it('keeps equal-width indicator geometry on narrow screens instead of scrolling the track', () => {
    expect(cssRules('.ds-segmented-control').some((rule) =>
      rule.includes('grid-template-columns: repeat(var(--ds-segmented-count, 1), minmax(0, 1fr))')
      && rule.includes('width: 100%')
      && rule.includes('overflow: visible')
    )).toBe(true);
    expect(cssRules('.ds-segmented-control__item').some((rule) => rule.includes('min-width: 0') && rule.includes('text-overflow: ellipsis'))).toBe(true);
  });
});
