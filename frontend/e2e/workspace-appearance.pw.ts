import { expect, test } from '@playwright/test';

const quietSurfaceSelectors = [
  '.ds-panel',
  '.ds-table-shell',
  '.ds-section-nav__item[data-selected="true"]',
  '.ds-tab[aria-selected="true"]'
];

function hasVisibleBorder(border: { width: string; color: string }) {
  const width = Number.parseFloat(border.width);
  if (width === 0) return false;
  if (border.color === 'transparent') return false;
  const alpha = border.color.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/i)?.[1];
  return alpha === undefined || Number(alpha) > 0;
}

async function expectTonalSurfacesWithoutOutlines(page: import('@playwright/test').Page) {
  for (const selector of quietSurfaceSelectors) {
    const surfaces = page.locator(selector);
    await expect(surfaces.first()).toBeVisible();
    const styles = await surfaces.evaluateAll(elements => elements.map(element => {
      const style = getComputedStyle(element);
      return {
        background: style.backgroundColor,
        borders: [
          { width: style.borderTopWidth, color: style.borderTopColor },
          { width: style.borderRightWidth, color: style.borderRightColor },
          { width: style.borderBottomWidth, color: style.borderBottomColor },
          { width: style.borderLeftWidth, color: style.borderLeftColor }
        ]
      };
    }));
    for (const style of styles) {
      expect(style.borders.some(hasVisibleBorder), `${selector} has no resting outline`).toBe(false);
      expect(style.background, `${selector} remains a tonal surface`).not.toBe('rgba(0, 0, 0, 0)');
    }
  }
}

for (const theme of ['light', 'dark']) {
  test(`workspace uses tonal grouping without losing controls (${theme})`, async ({ page }) => {
    await page.goto('/e2e/fixtures/workspace-appearance.html');
    await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
    await expect(page.getByRole('heading', { name: '经营工作台' })).toBeVisible();

    await expectTonalSurfacesWithoutOutlines(page);
    const selectedNav = page.getByRole('button', { name: /^概览/ });
    await expect(selectedNav).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('tab', { name: /本周/ }).click();
    await expect(page.getByRole('tab', { name: /本周/ })).toHaveAttribute('aria-selected', 'true');
    await page.locator('.ds-kpi-card').first().click();
    await expect(page.getByRole('button', { name: /^待处理/ }).first()).toHaveAttribute('aria-pressed', 'true');

    const density = page.getByRole('group', { name: '列表密度' });
    const compact = density.getByRole('button', { name: '紧凑' });
    await compact.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(compact).toBeFocused();
    expect(await compact.evaluate(element => element.matches(':focus-visible'))).toBe(true);
    expect(await compact.evaluate(element => getComputedStyle(element).boxShadow !== 'none')).toBe(true);
    await compact.press('Enter');
    await expect(compact).toHaveAttribute('aria-pressed', 'true');
    const segmentedStyles = await density.evaluate(element => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, border: { width: style.borderTopWidth, color: style.borderTopColor } };
    });
    expect(segmentedStyles.background).not.toBe('rgba(0, 0, 0, 0)');
    expect(hasVisibleBorder(segmentedStyles.border)).toBe(false);

    const statusBadge = page.getByTestId('status-badge');
    await expect(statusBadge).toHaveText('待处理');
    const badgeStyles = await statusBadge.evaluate(element => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, border: { width: style.borderTopWidth, color: style.borderTopColor } };
    });
    expect(badgeStyles.background).not.toBe('rgba(0, 0, 0, 0)');
    expect(hasVisibleBorder(badgeStyles.border)).toBe(false);
    await statusBadge.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(statusBadge).toBeFocused();
    expect(await statusBadge.evaluate(element => element.matches(':focus-visible'))).toBe(true);
    expect(await statusBadge.evaluate(element => getComputedStyle(element).boxShadow !== 'none')).toBe(true);
    await statusBadge.press('Enter');
    await expect(statusBadge).toHaveText('需关注');

    const taskName = page.getByRole('textbox', { name: '任务名称' });
    await expect(taskName).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('alert').filter({ hasText: '请填写任务名称' })).toBeVisible();
    const fieldBorder = await taskName.evaluate(element => getComputedStyle(element).borderTopWidth);
    expect(Number.parseFloat(fieldBorder)).toBeGreaterThan(0);
    await taskName.focus();
    expect(await taskName.evaluate(element => element.matches(':focus-visible'))).toBe(true);
    expect(await taskName.evaluate(element => getComputedStyle(element).outlineWidth !== '0px' || getComputedStyle(element).boxShadow !== 'none')).toBe(true);

    const trigger = page.getByRole('button', { name: '新建任务' });
    await trigger.focus();
    await trigger.press('Enter');
    await expect(page.getByRole('dialog', { name: '新建任务' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '新建任务' })).toBeHidden();
    await expect(trigger).toBeFocused();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('heading', { name: '经营工作台' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
