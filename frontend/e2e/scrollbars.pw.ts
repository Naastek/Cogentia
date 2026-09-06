import { expect, test, type Locator, type Page } from '@playwright/test';

async function rail(page: Page, viewport: Locator, axis: 'x' | 'y') {
  await expect(viewport).toHaveAttribute('data-ds-scrollport', '');
  const id = await viewport.getAttribute('id');
  return page.locator(`.ds-scrollbar[data-scrollport="${id}"][data-axis="${axis}"]`);
}

async function drag(page: Page, track: Locator, horizontal: boolean, distance: number) {
  const bounds = await track.boundingBox();
  const thumb = await track.locator('.ds-scrollbar__thumb').boundingBox();
  if (!bounds || !thumb) throw new Error('Expected a visible custom rail');
  // Deliberately grab the transparent part of the hit area, outside the 4px paint.
  const x = horizontal ? thumb.x + thumb.width / 2 : bounds.x + 2;
  const y = horizontal ? bounds.y + 2 : thumb.y + thumb.height / 2;
  await page.mouse.move(x, y);
  await expect(track).toHaveCSS('pointer-events', 'auto');
  await page.mouse.down();
  await page.mouse.move(x + (horizontal ? distance : 0), y + (horizontal ? 0 : distance), { steps: 8 });
  await page.mouse.up();
}

for (const theme of ['light', 'dark']) {
  test(`custom rails hide at rest and support both table axes and enlarged drag targets (${theme})`, async ({ page }) => {
    await page.goto('/e2e/fixtures/scrollbars.html');
    await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
    const viewport = page.locator('.ds-table-wrap');
    const horizontal = await rail(page, viewport, 'x');
    const vertical = await rail(page, viewport, 'y');
    await expect(page.locator('.ds-table-horizontal-scroll')).toHaveCount(0);
    await expect(horizontal).toHaveCount(1);
    await page.mouse.move(0, 0);
    await expect(viewport).toHaveCSS('scrollbar-width', 'none');
    await expect(horizontal.locator('span')).toHaveCSS('opacity', '0');
    await expect(vertical.locator('span')).toHaveCSS('opacity', '0');
    await expect(horizontal).toHaveCSS('pointer-events', 'none');
    await expect(vertical).toHaveCSS('pointer-events', 'none');
    await expect(horizontal).toHaveCSS('height', '16px');
    await expect(horizontal.locator('span')).toHaveCSS('height', '4px');
    await drag(page, horizontal, true, 140);
    await expect.poll(() => viewport.evaluate(element => element.scrollLeft)).toBeGreaterThan(100);
    await expect(horizontal.locator('span')).toHaveCSS('opacity', '1');
    await drag(page, vertical, false, 80);
    await expect.poll(() => viewport.evaluate(element => element.scrollTop)).toBeGreaterThan(100);
    await page.mouse.move(0, 0);
    await expect(horizontal.locator('span')).toHaveCSS('opacity', '0');
    await expect(vertical.locator('span')).toHaveCSS('opacity', '0');
    await viewport.focus();
    await page.keyboard.press('Home');
    await expect.poll(() => viewport.evaluate(element => element.scrollLeft)).toBe(0);
    await page.keyboard.press('End');
    await expect.poll(() => viewport.evaluate(element => Math.abs(element.scrollWidth - element.clientWidth - element.scrollLeft))).toBeLessThan(2);
    await page.setViewportSize({ width: 2200, height: 720 });
    await expect(horizontal).toBeHidden();
    // When horizontal overflow disappears, vertical keyboard access must survive the React update.
    await expect(viewport).toHaveAttribute('tabindex', '0');
    await viewport.focus();
    await page.keyboard.press('End');
    await expect.poll(() => viewport.evaluate(element => Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop))).toBeLessThan(2);
  });
}

test('dragging a DataTable multi-select filter rail keeps its current filter layer open', async ({ page }) => {
  await page.goto('/e2e/fixtures/scrollbars.html');
  await page.getByRole('button', { name: '滚动筛选筛选' }).click();

  const filterLayer = page.getByRole('group', { name: '滚动筛选筛选选单' });
  const options = page.getByRole('listbox', { name: '滚动筛选' });
  await expect(filterLayer).toBeVisible();
  await expect(options.getByRole('option')).toHaveCount(60);

  const optionsY = await rail(page, options, 'y');
  await drag(page, optionsY, false, 35);
  await expect.poll(() => options.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(filterLayer).toBeVisible();
  await expect(options).toBeVisible();
});

test('nested clips, shrinking content, textarea and portaled dialog retain scrolling and lifecycle', async ({ page }) => {
  await page.goto('/e2e/fixtures/scrollbars.html');
  const inner = page.locator('#nested-inner');
  await inner.scrollIntoViewIfNeeded();
  const nestedY = await rail(page, inner, 'y');
  const outer = page.locator('#nested-outer');
  const clip = await outer.boundingBox();
  const nestedRect = await nestedY.boundingBox();
  expect(nestedRect!.y).toBeGreaterThanOrEqual(clip!.y);
  expect(nestedRect!.y + nestedRect!.height).toBeLessThanOrEqual(clip!.y + clip!.height + 1);
  await drag(page, nestedY, false, 30);
  await expect.poll(() => inner.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await page.getByRole('button', { name: '切换内容长度' }).click();
  await expect(nestedY).toBeHidden();
  await expect(await rail(page, inner, 'x')).toBeHidden();
  const textarea = page.getByRole('textbox', { name: '滚动文本框' });
  await textarea.scrollIntoViewIfNeeded();
  const textareaY = await rail(page, textarea, 'y');
  await drag(page, textareaY, false, 30);
  await expect.poll(() => textarea.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(textarea).toHaveCSS('scrollbar-width', 'none');
  await page.getByRole('button', { name: '打开滚动弹窗' }).click();
  const dialog = page.getByRole('dialog', { name: '滚动弹窗' });
  await expect(dialog).toBeVisible();
  const modalViewport = page.locator('#modal-scroll');
  const modalY = await rail(page, modalViewport, 'y');
  await drag(page, modalY, false, 60);
  await expect.poll(() => modalViewport.evaluate(element => element.scrollTop)).toBeGreaterThan(100);
  await expect(dialog).toBeVisible();
  await modalViewport.focus();
  await page.keyboard.press('Home');
  await expect.poll(() => modalViewport.evaluate(element => element.scrollTop)).toBe(0);
  const combo = page.getByRole('combobox');
  await combo.click();
  const options = page.getByRole('listbox');
  const optionsY = await rail(page, options, 'y');
  await expect(optionsY).toBeVisible();
  await drag(page, optionsY, false, 35);
  await expect.poll(() => options.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(options).toBeVisible();
  expect(await options.locator('.ds-scrollbar').count()).toBe(0);
  await options.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const pageOffset = await page.evaluate(() => document.documentElement.scrollTop);
  const dialogOffset = await modalViewport.evaluate(element => element.scrollTop);
  const optionRail = await optionsY.boundingBox();
  await page.mouse.move(optionRail!.x + 8, optionRail!.y + 20);
  await page.mouse.wheel(0, 500);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollTop)).toBe(pageOffset);
  expect(await modalViewport.evaluate(element => element.scrollTop)).toBe(dialogOffset);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '关闭滚动弹窗' }).click();
  await expect(dialog).toBeHidden();
  await expect(modalY).toHaveCount(0);
  await expect(optionsY).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
