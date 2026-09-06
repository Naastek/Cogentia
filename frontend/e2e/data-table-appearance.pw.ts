import { expect, test, type Page } from '@playwright/test';

async function expectContinuousSelection(page: Page) {
  const row = page.locator('tbody tr[data-selected="true"]');
  await expect(row).toHaveCount(1);
  const edges = await row.locator('td[data-column-key]').evaluateAll(cells => cells
    .filter(cell => ['name', 'description', 'status'].includes(cell.getAttribute('data-column-key') ?? ''))
    .map(cell => {
      const rect = cell.getBoundingClientRect();
      return { x: Math.round(rect.x + rect.width / 2), top: Math.ceil(rect.top), bottom: Math.floor(rect.bottom) - 1 };
    }));
  // Compare actual painted pixels: computed styles alone miss a sticky background
  // covering a row-level shadow. These clips exclude text and vertical dividers.
  for (const side of ['top', 'bottom'] as const) {
    const clips = [];
    for (const edge of edges) {
      clips.push(await page.screenshot({
        clip: { x: edge.x, y: edge[side], width: 8, height: 1 },
        animations: 'disabled', scale: 'css'
      }));
    }
    expect(clips[0].equals(clips[1]), `left frozen ${side} edge matches ordinary cell`).toBe(true);
    expect(clips[2].equals(clips[1]), `right frozen ${side} edge matches ordinary cell`).toBe(true);
  }
}

async function headerCenters(page: Page) {
  return page.locator('th[data-column-key="brand"] .ds-table-header-title').evaluate(title => {
    const rect = title.getBoundingClientRect();
    const cell = title.closest('th')!.getBoundingClientRect();
    return { title: rect.x + rect.width / 2, cell: cell.x + cell.width / 2 };
  });
}

for (const theme of ['light', 'dark']) {
  test(`tonal frozen selection stays continuous and header menus do not shift titles (${theme})`, async ({ page }) => {
    await page.goto('/e2e/fixtures/data-table-appearance.html');
    await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
    await expect(page.getByRole('cell', { name: '姜黄饮品', exact: true })).toBeVisible();
    await page.mouse.move(0, 0);

    const center = await headerCenters(page);
    expect(Math.abs(center.title - center.cell)).toBeLessThan(1);
    const autoTitle = page.locator('th[data-column-key="category"] .ds-table-header-title');
    expect(await autoTitle.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expectContinuousSelection(page);
    // Resting selection is a continuous fill, with no perimeter outline.
    const selectedDescription = page.locator('tr[data-selected="true"] td[data-column-key="description"]');
    await expect(selectedDescription).toHaveCSS('box-shadow', 'none');
    const selectedNameCell = page.locator('tr[data-selected="true"] td[data-column-key="name"]');
    expect(await selectedNameCell.evaluate(element => getComputedStyle(element).boxShadow)).not.toContain('inset');

    const header = page.locator('th[data-column-key="brand"]');
    await header.hover();
    await expect(header.getByRole('button', { name: '品牌列表头更多操作' })).toHaveCSS('opacity', '1');
    expect(await headerCenters(page)).toEqual(center);

    const productMenu = page.getByRole('button', { name: '产品名称列表头更多操作' });
    await productMenu.focus();
    await productMenu.press('Enter');
    await expect(page.getByRole('menu', { name: '产品名称列操作' })).toBeVisible();
    await page.getByRole('menuitem', { name: '降序', exact: true }).click();
    await expect(page.locator('th[data-column-key="name"]').getByLabel('降序')).toBeVisible();

    await page.getByRole('cell', { name: '红枣饮品', exact: true }).click();
    await expectContinuousSelection(page);
    // Closing a real row menu with Escape returns keyboard focus to its row.
    // Native table-row outlines are also occluded by sticky cells.
    await page.keyboard.press('Tab');
    const selectedRow = page.locator('tbody tr[data-selected="true"]');
    await selectedRow.focus();
    await expect(selectedRow).toBeFocused();
    expect(await selectedRow.evaluate(row => row.matches(':focus-visible'))).toBe(true);
    await expectContinuousSelection(page);

    // Exercise the paint states used by column dragging on the same selected row.
    const selectedName = page.locator('tr[data-selected="true"] td[data-column-key="name"]');
    for (const placement of ['before', 'after']) {
      await selectedName.evaluate((element, value) => { element.setAttribute('data-column-drop-indicator', value); }, placement);
      const shadow = await selectedName.evaluate(element => getComputedStyle(element).boxShadow);
      expect(shadow).toContain(`${placement === 'before' ? '' : '-'}1px 0px 0px`);
    }
    await selectedName.evaluate(element => {
      element.removeAttribute('data-column-drop-indicator');
      element.setAttribute('data-column-dragging', 'true');
    });
    expect(await selectedName.evaluate(element => getComputedStyle(element).getPropertyValue('--table-cell-drag-shadow').trim())).toBe('0 0 transparent');
    await expect(selectedName).toHaveCSS('opacity', '1');
    await selectedName.evaluate(element => element.removeAttribute('data-column-dragging'));
    await page.locator('.ds-table-wrap').evaluate(element => { element.scrollLeft = 280; });
    await expectContinuousSelection(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('cell', { name: '红枣饮品', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
