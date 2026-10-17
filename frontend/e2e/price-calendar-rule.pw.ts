import { devices, expect, test } from '@playwright/test';

for (const width of [320, 390, 430, 844]) {
  test(`price-calendar rule hints wrap and footer stays reachable at ${width}px`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height: 844 }, baseURL });
    try {
      const page = await context.newPage();
      await page.goto('/e2e/fixtures/price-calendar-rule.html');
      const dialog = page.getByRole('dialog', { name: '编辑活动规则' });
      const hint = page.getByText('同组按当前顺序选择首个满足条件的活动；留空可叠加。', { exact: true });
      await expect(hint).toBeVisible();
      expect(await hint.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

      await page.setViewportSize({ width, height: 420 });
      const name = page.getByRole('textbox', { name: '活动名称', exact: true });
      await name.fill('合成规则，不保存');
      await expect(name).toBeFocused();
      expect(await name.evaluate(element => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16);
      expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);

      const close = dialog.getByRole('button', { name: '关闭', exact: true });
      await close.scrollIntoViewIfNeeded();
      const layout = await close.evaluate(element => {
        const rect = element.getBoundingClientRect();
        return { height: rect.height, inViewport: rect.x >= 0 && rect.right <= innerWidth && rect.y >= 0 && rect.bottom <= innerHeight,
          hit: element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)) };
      });
      expect(layout).toMatchObject({ inViewport: true, hit: true });
      expect(layout.height).toBeGreaterThanOrEqual(44);
      await close.tap();
      await expect(dialog).toBeHidden();
      await expect(page.getByText('规则编辑已关闭', { exact: true })).toBeVisible();
    } finally { await context.close(); }
  });
}
