import { devices, expect, test, type Locator, type Page } from '@playwright/test';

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

test('wheel remainder reaches the page and a trackpad gesture stays on its initial axis', async ({ page }) => {
  await page.goto('/e2e/fixtures/scrollbars.html');
  const viewport = page.locator('.ds-table-wrap');
  await expect(viewport).toHaveAttribute('data-ds-scrollport', '');
  for (const overRail of [false, true]) {
    await page.evaluate(() => scrollTo(0, 0));
    await viewport.evaluate(e => { e.scrollTop = e.scrollHeight - e.clientHeight - 10; e.scrollLeft = 0; });
    const box = (await viewport.boundingBox())!;
    await page.mouse.move(box.x + box.width - (overRail ? 8 : 70), box.y + 80);
    await page.waitForTimeout(200);
    await page.mouse.wheel(0, 160);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
    expect(await viewport.evaluate(e => e.scrollHeight - e.clientHeight - e.scrollTop)).toBeLessThan(2);
  }
  await page.evaluate(() => scrollTo(0, 0));
  await viewport.evaluate(e => { e.scrollTop = 100; e.scrollLeft = 100; });
  const box = (await viewport.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 100);
  await page.waitForTimeout(200);
  await page.mouse.wheel(100, 150);
  await expect.poll(() => viewport.evaluate(e => e.scrollTop)).toBeGreaterThan(200);
  expect(await viewport.evaluate(e => e.scrollLeft)).toBe(100);
  await page.waitForTimeout(200);
  await page.mouse.wheel(150, 80);
  await expect.poll(() => viewport.evaluate(e => e.scrollLeft)).toBeGreaterThan(200);
  expect(await viewport.evaluate(e => e.scrollTop)).toBe(250);
  // Zoom wheel gestures are left uncancelled, including over a custom rail.
  const prevented = await viewport.evaluate(e => {
    const event = new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, cancelable: true, bubbles: true });
    e.dispatchEvent(event); return event.defaultPrevented;
  });
  expect(prevented).toBe(false);
});

for (const width of [320, 390, 430, 844]) {
  test(`touch keeps horizontal intent, chains vertical scrolling, and aligns controls at ${width}px`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height: 844 }, baseURL });
    const page = await context.newPage();
    try {
      await page.goto('/e2e/fixtures/scrollbars.html');
      const table = page.locator('.ds-table-wrap');
      await expect(table).toHaveAttribute('data-ds-scrollport', '');
      const client = await context.newCDPSession(page);
      const swipe = async (x: number, y: number, dx: number, dy: number) => {
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let n = 1; n <= 8; n++) {
          await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * n / 8, y: y + dy * n / 8 }] });
          await page.waitForTimeout(20);
        }
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForTimeout(250);
      };
      // Native input sizing varies with platform fonts. Exercise the 245px
      // content floor seen in Linux CI on macOS too (225px input + cell padding).
      await page.getByRole('textbox', { name: '表格内编辑' }).evaluate(element => {
        element.style.minWidth = '225px';
      });
      const resizer = page.getByRole('separator', { name: '调整验收名称列宽' });
      const header = resizer.locator('..');
      const originalWidth = (await header.boundingBox())!.width;
      const originalValue = Number(await resizer.getAttribute('aria-valuenow'));
      // Grow, then return above the auto-layout content floor. Keep the handle
      // inside its scrollport so the second real touch can reach it at 320px.
      const initialHandle = (await resizer.boundingBox())!;
      const tableBounds = (await table.boundingBox())!;
      const growth = Math.min(24, Math.floor(tableBounds.x + tableBounds.width - initialHandle.x - initialHandle.width / 2) - 4);
      expect(growth).toBeGreaterThan(5);
      for (const delta of [growth, -growth]) {
        const resizeBox = (await resizer.boundingBox())!;
        await swipe(resizeBox.x + resizeBox.width / 2, resizeBox.y + resizeBox.height / 2, delta, 0);
        const offset = delta > 0 ? delta : 0;
        await expect(resizer).toHaveAttribute('aria-valuenow', String(originalValue + offset));
        await expect.poll(async () => Math.abs((await header.boundingBox())!.width - originalWidth - offset)).toBeLessThan(1);
        expect(await table.evaluate(e => e.scrollLeft)).toBe(0);
        await expect(resizer).not.toHaveAttribute('data-resizing', 'true');
      }
      // A subsequent table gesture must work after the resize capture is released.
      await table.evaluate(e => { e.scrollTop = 100; e.scrollLeft = 0; });
      let bounds = (await table.boundingBox())!;
      await swipe(bounds.x + bounds.width - 40, bounds.y + 100, -140, -25);
      await expect.poll(() => table.evaluate(e => e.scrollLeft)).toBeGreaterThan(100);
      expect(await table.evaluate(e => e.scrollTop)).toBe(100);
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await table.evaluate(e => { e.scrollTop = 0; e.scrollLeft = 0; });
      const nested = page.locator('#cell-scroll');
      const nestedBox = (await nested.boundingBox())!;
      await swipe(nestedBox.x + 140, nestedBox.y + 20, -90, 0);
      expect(await nested.evaluate(e => e.scrollLeft)).toBeGreaterThan(30);
      expect(await table.evaluate(e => e.scrollLeft)).toBe(0);
      const input = page.getByRole('textbox', { name: '表格内编辑' });
      const inputBox = (await input.boundingBox())!;
      await input.evaluate(e => { e.dataset.cancelledTouch = 'false'; document.addEventListener('touchmove', event => { if (event.target === e && event.defaultPrevented) e.dataset.cancelledTouch = 'true'; }); });
      await swipe(inputBox.x + 120, inputBox.y + inputBox.height / 2, -60, 0);
      await expect(input).toHaveAttribute('data-cancelled-touch', 'false');
      await input.fill('选择与编辑保持可用');
      await expect(input).toHaveValue('选择与编辑保持可用');
      await input.blur();
      await table.evaluate(e => { e.scrollTop = 0; e.scrollLeft = 0; });
      const textCell = table.locator('tbody tr').nth(3).locator('td').first();
      const textBox = (await textCell.boundingBox())!;
      await page.mouse.move(textBox.x + 20, textBox.y + textBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(textBox.x + 100, textBox.y + textBox.height / 2, { steps: 6 });
      await page.mouse.up();
      expect(await table.evaluate(e => e.scrollLeft)).toBe(0);
      expect(await page.evaluate(() => getSelection()!.toString().length)).toBeGreaterThan(0);
      await page.evaluate(() => getSelection()!.removeAllRanges());
      // Start within the visual bottom rail: it must not capture touch as a thumb drag.
      await table.evaluate(e => { e.scrollTop = e.scrollHeight; });
      bounds = (await table.boundingBox())!;
      const left = await table.evaluate(e => e.scrollLeft);
      // Mouse activity makes the rail hittable even in a coarse-pointer context.
      const vertical = await rail(page, table, 'y');
      await drag(page, vertical, false, -30);
      expect(await table.evaluate(e => e.scrollTop)).toBeLessThan(await table.evaluate(e => e.scrollHeight - e.clientHeight));
      await table.evaluate(e => { e.scrollTop = e.scrollHeight; });
      await swipe(bounds.x + bounds.width / 2, Math.min(800, bounds.y + bounds.height - 8), -20, -180);
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(30);
      expect(await table.evaluate(e => e.scrollLeft)).toBe(left);
      await page.evaluate(() => scrollTo(0, 0));
      const checkbox = page.getByRole('checkbox', { name: '保留历史记录' });
      const layout = await checkbox.evaluate(e => {
        const label = e.closest('label')!; const text = label.querySelector('span')!;
        const a = e.getBoundingClientRect(); const b = text.getBoundingClientRect();
        return { centerDelta: Math.abs(a.y + a.height / 2 - b.y - b.height / 2), height: label.getBoundingClientRect().height };
      });
      expect(layout.centerDelta).toBeLessThan(2); expect(layout.height).toBeGreaterThanOrEqual(44);
      const launcher = page.getByRole('button', { name: '固定操作', exact: true });
      // Place the launcher over a real sticky table header to catch stacking regressions.
      const tableTop = (await table.boundingBox())!.y;
      await launcher.evaluate((e, top) => { const root = e.closest<HTMLElement>('.ds-global-floating-action')!; root.style.top = `${top}px`; root.style.bottom = 'auto'; }, tableTop);
      expect(await launcher.evaluate(e => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
      await launcher.click();
      const dialog = page.getByRole('dialog', { name: '滚动弹窗' });
      await expect(dialog).toBeVisible();
      const dialogBounds = (await dialog.boundingBox())!;
      expect(Math.abs(dialogBounds.x - (width - dialogBounds.x - dialogBounds.width))).toBeLessThan(2);
      expect(dialogBounds.x).toBeGreaterThanOrEqual(12);
      expect(dialogBounds.y).toBeGreaterThanOrEqual(12);
      await page.getByRole('button', { name: '关闭滚动弹窗' }).click();
      await expect(dialog).toBeHidden();
      await page.evaluate(() => scrollTo(0, 0));
      const pinchBounds = (await table.boundingBox())!;
      // The synthesized pinch can leave scale at 1 on Linux even on a bare page.
      // Move two real touch points apart; keep the browser's actual zoom assertion.
      const pinch = async () => {
        const points = (distance: number) => [
          { id: 1, x: pinchBounds.x + pinchBounds.width / 2 - distance, y: pinchBounds.y + 150 },
          { id: 2, x: pinchBounds.x + pinchBounds.width / 2 + distance, y: pinchBounds.y + 150 }
        ];
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(60) });
        for (let step = 1; step <= 12; step++) {
          await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(60 + step * 5) });
          await page.waitForTimeout(20);
        }
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      };
      // Negative control: the same gesture must respect a surface that blocks zoom.
      await table.evaluate(element => { element.style.touchAction = 'none'; });
      await expect(table).toHaveCSS('touch-action', 'none');
      await pinch();
      expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);
      await table.evaluate(element => { element.style.removeProperty('touch-action'); });
      await expect(table).toHaveCSS('touch-action', 'auto');
      await pinch();
      await expect.poll(() => page.evaluate(() => visualViewport!.scale)).toBeGreaterThan(1.1);
      await client.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await page.locator('meta[name="viewport"]').getAttribute('content')).not.toMatch(/user-scalable=no|maximum-scale/);
    } finally { await context.close(); }
  });
}
