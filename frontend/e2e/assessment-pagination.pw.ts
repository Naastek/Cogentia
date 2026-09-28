import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { renderAssessmentDocument } from '../../backend/src/workflows/assessment/renderDocument';
import type { AssessmentDocument } from '../../backend/src/workflows/assessment/sourceMapping';

const productionCsp = readFileSync('nginx.conf', 'utf8').match(/Content-Security-Policy "([^"]+)"/)![1];
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function fixture(count: number, long: boolean): AssessmentDocument {
  return {
    personRecordId: 'recPagination', month: '2026-09',
    employee: { name: '本地验收·分页案例', employeeNo: 'DEMO-PAGES', department: '示例组织', position: '示例岗位', hireDate: null },
    items: Array.from({ length: count + 5 }, (_, i) => ({
      recordId: `recItem${i}`, dimension: i < count ? '业务考核' : '能力与态度', name: `示例项目${i + 1}`,
      rule: long && i === 0 ? '超长规则开始' + '逐项核验真实完成情况，保留所有目标说明。'.repeat(130) + '规则结束' : '按来源记录的目标与规则进行评价。',
      maxScore: 120, weight: 1 / (count + 5), target: i < count ? 100 : null, actual: i < count ? 100 : null,
      dataScore: i < count ? 100 : null, evaluationScore: i < count ? null : 100, totalScore: 100, weightedScore: 100 / (count + 5),
      output: i === 0 ? (long ? '产出开始' + '已交付成果，逐项核验。'.repeat(300) + '产出结束' : '已交付月度成果') : null,
      note: long && i === 0 ? '长注释开始' + '这是保留完整信息的本地验收注释。'.repeat(330) + '注释结束' : null
    })),
    finalScore: 100, businessScore: 50, abilityScore: 50, weightTotal: 1, readyToArchive: true, issues: []
  };
}

test('a summary that cannot share a fresh page does not displace the preceding item', async ({ page }) => {
  const doc = fixture(2, false);
  // Constrain the body to three ordinary rows and make Total two rows tall.
  // This isolates the capacity boundary from platform-specific font metrics.
  const html = renderAssessmentDocument(doc).replace('</style>', `
    .business-page .page-body { flex: none; height: 150px; }
    .business-table .column-groups { display: none; }
    .business-table th { height: 30px; padding: 0; line-height: 1; }
    .business-table td { padding: 0; line-height: 1; }
    .business-table tr[data-record-id] { height: 50px; }
    .business-table .business-total { height: 110px; }
  </style>`);
  await page.route('**/assessment-capacity-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('/assessment-capacity-fixture');
  await expect(page.locator('html')).toHaveAttribute('data-pagination', 'ready');
  const tables = page.locator('#assessment-pages .business-table').filter({ has: page.locator('tbody tr') });
  await expect(tables).toHaveCount(2);
  await expect(tables.first().locator('tbody tr')).toHaveCount(2);
  await expect(tables.last().locator('.business-total')).toHaveCount(1);
  await expect(page.locator('#assessment-pages tr[data-record-id="recItem1"]')).toHaveCount(1);
});
test('a trailing explanation stays with the final item and Total instead of a header-only page', async ({ page }) => {
  const html = renderAssessmentDocument(fixture(2, false)).replace('</style>', `
    .business-page .page-body { flex: none; height: 175px; }
    .business-table th { height: 20px; padding: 0; line-height: 1; }
    .business-table td { height: 40px; padding: 0; line-height: 1; }
    .business-page .rule-note { height: 40px; margin: 0; }
  </style>`);
  await page.route('**/assessment-tail-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('/assessment-tail-fixture');
  await expect(page.locator('html')).toHaveAttribute('data-pagination', 'ready');
  const pages = page.locator('#assessment-pages > .business-page');
  await expect(pages).toHaveCount(2);
  await expect(pages.first().locator('.business-table tbody tr')).toHaveCount(1);
  await expect(pages.last().locator('tr[data-record-id="recItem1"]')).toHaveCount(1);
  await expect(pages.last().locator('.business-total')).toHaveCount(1);
  await expect(pages.last().locator('.rule-note')).toHaveCount(1);
  for (const item of await pages.all()) {
    expect(await item.locator('.page-body').evaluate(body => body.scrollHeight - body.clientHeight)).toBeLessThanOrEqual(0);
  }
  await expect(page.locator('#assessment-pages tr[data-record-id="recItem0"]')).toHaveCount(1);
  await expect(page.locator('#assessment-pages .business-total')).toHaveCount(1);
});

test('notes use source ordinals and keep the trailing explanation with the last note', async ({ page }) => {
  const doc = fixture(2, false);
  doc.items[1].note = '按实际完成情况给予评分';
  doc.items[1].name = '不应在注释中重复的项目名称\n及补充说明';
  const html = renderAssessmentDocument(doc).replace('</style>', `
    .business-page .page-body { flex: none; height: 240px; }
    .business-table th { height: 20px; padding: 0; line-height: 1; }
    .business-table td { height: 40px; padding: 0; line-height: 1; }
    .business-page .notes { margin: 0; height: 50px; }
    .business-page .rule-note { height: 40px; margin: 0; }
  </style>`);
  await page.route('**/assessment-note-tail', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('/assessment-note-tail');
  await expect(page.locator('html')).toHaveAttribute('data-pagination', 'ready');
  const pages = page.locator('#assessment-pages > .business-page');
  await expect(pages).toHaveCount(2);
  await expect(pages.last().locator('.notes li')).toHaveText('2.按实际完成情况给予评分');
  await expect(pages.last().locator('.rule-note')).toHaveCount(1);
  await expect(page.locator('#assessment-pages .note-name')).toHaveCount(0);
  await expect(pages.locator('.notes')).not.toContainText(doc.items[1].name!);
  for (const item of await pages.all()) expect(await item.locator('.page-body').evaluate(body => body.scrollHeight - body.clientHeight)).toBeLessThanOrEqual(0);
});

test('a single final table item shares its continuation page with a preceding item', async ({ page }) => {
  const doc = fixture(4, false);
  const html = renderAssessmentDocument(doc).replace('</style>', `
    .business-page .page-body { flex: none; height: 200px; }
    .business-table th { height: 20px; padding: 0; line-height: 1; }
    .business-table td { height: 40px; padding: 0; line-height: 1; }
    .business-page .rule-note { height: 20px; margin: 0; font-size: 6px; }
  </style>`);
  await page.route('**/assessment-row-tail', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('/assessment-row-tail');
  await expect(page.locator('html')).toHaveAttribute('data-pagination', 'ready');
  const pages = page.locator('#assessment-pages > .business-page');
  await expect(pages).toHaveCount(2);
  for (const item of await pages.all()) {
    await expect(item.locator('tr[data-record-id]')).toHaveCount(2);
    expect(await item.locator('.page-body').evaluate(body => body.scrollHeight - body.clientHeight)).toBeLessThanOrEqual(0);
  }
  expect(await pages.locator('tr[data-record-id]').evaluateAll(rows => rows.map(row => row.getAttribute('data-record-id')))).toEqual(['recItem0', 'recItem1', 'recItem2', 'recItem3']);
});

test('grouped assessment columns keep project names within their cells and numeric columns compact', async ({ page }, testInfo) => {
  const doc = fixture(9, false);
  doc.items.forEach((item, index) => { item.weight = index < 9 ? (index === 7 ? 0.4 : index === 8 ? 0.1 : 0) : 0.1; item.weightedScore = item.weight * 100; });
  doc.items[0].name = '8 月鹰嘴豆奶黑米奶销售目标';
  doc.items[1].name = '较长项目名称完整显示且不遮挡评分规则';
  const html = renderAssessmentDocument(doc);
  await page.route('**/assessment-groups-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('/assessment-groups-fixture');
  await expect(page.locator('html')).toHaveAttribute('data-pagination', 'ready');
  const table = page.locator('#assessment-pages .business-table').first();
  await expect(table.locator('.column-groups')).toHaveText('月初项目月末评价');
  await expect(table.locator('.column-labels th').first()).toHaveText('');
  const geometry = await table.evaluate(table => {
    const row = table.querySelector('tbody tr')!;
    const cells = row.querySelectorAll('td');
    const names = Array.from(table.querySelectorAll('.item-name'), cell => {
      const label = cell.querySelector('span')!;
      const range = document.createRange(); range.selectNodeContents(label);
      return { whitespace: getComputedStyle(cell).whiteSpace, right: range.getBoundingClientRect().right, cellRight: cell.getBoundingClientRect().right };
    });
    return { ordinal: cells[0].getBoundingClientRect().width, project: cells[1].getBoundingClientRect().width, max: cells[3].getBoundingClientRect().width, total: cells[8].getBoundingClientRect().width, names };
  });
  expect(geometry.ordinal).toBeCloseTo(7 * 96 / 25.4, 1);
  expect(geometry.project).toBeGreaterThan(200);
  expect(geometry.max).toBeLessThan(48);
  expect(geometry.total).toBeLessThan(80);
  for (const name of geometry.names) {
    expect(name.whitespace).toBe('pre-wrap');
    expect(name.right).toBeLessThanOrEqual(name.cellRight);
  }
  await page.locator('#assessment-pages > article').first().screenshot({ path: testInfo.outputPath('grouped-assessment.png') });
});

test('a failed embedded font blocks printing instead of paginating with fallback metrics', async ({ page }) => {
  const html = renderAssessmentDocument(fixture(1, false)).replace(/data:font\/woff2;base64,[A-Za-z0-9+/=]+/g, 'data:font/woff2;base64,AAAA');
  await page.route('**/assessment-font-failure', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('/assessment-font-failure');
  await expect(page.locator('html')).toHaveAttribute('data-pagination', 'error');
  await expect(page.locator('#pagination-status')).toHaveText('文档字体加载失败，请刷新后重试。');
  await expect(page.locator('#print-document')).toBeDisabled();
  await expect(page.locator('#assessment-pages > article')).toHaveCount(0);
});

test('multiline names remain one source item with one score in both dimensions', async ({ page }) => {
  const doc = fixture(1, false);
  doc.items[0].name = '新项目设计与方案研究\n可利用示例研发与工厂资源；';
  doc.items[1].name = '岗位知识\n结合示例任务评价';
  await page.route('**/assessment-multiline-fixture', route => route.fulfill({ contentType: 'text/html', body: renderAssessmentDocument(doc) }));
  await page.goto('/assessment-multiline-fixture');
  await expect(page.locator('html')).toHaveAttribute('data-pagination', 'ready');
  await expect(page.locator('#print-document')).toBeEnabled();
  for (const item of doc.items.slice(0, 2)) {
    const row = page.locator(`#assessment-pages tr[data-record-id="${item.recordId}"]`);
    await expect(row).toHaveCount(1);
    expect(await row.locator('.item-name').textContent()).toBe(item.name);
    const geometry = await row.locator('.item-name span').evaluate(label => ({
      height: label.getBoundingClientRect().height,
      lineHeight: parseFloat(getComputedStyle(label).lineHeight)
    }));
    expect(geometry.height).toBeGreaterThanOrEqual(geometry.lineHeight * 2 - 1);
    await expect(row.locator('.weighted')).toHaveCount(1);
  }
  await expect(page.locator('#assessment-pages tr[data-record-id]')).toHaveCount(doc.items.length);
});

for (const scenario of [{ name: 'normal', count: 5, long: false }, { name: 'many', count: 30, long: false }, { name: 'long', count: 1, long: true }]) {
  test(`assessment pagination: ${scenario.name}, production CSP, preview and PDF agree`, async ({ page }, testInfo) => {
    const doc = fixture(scenario.count, scenario.long);
    if (scenario.long) {
      doc.items[0].name = '长名称开始\n' + '同一记录保留换行与全部说明😀。\n'.repeat(180) + '长名称结束';
      doc.items[1].name = '能力名称开始\n' + '同一能力项目保留完整说明。\n'.repeat(100) + '能力名称结束';
    }
    const html = renderAssessmentDocument(doc);
    await page.route('**/assessment-layout-fixture', route => route.fulfill({
      contentType: 'text/html; charset=utf-8', headers: { 'Content-Security-Policy': productionCsp },
      body: `<iframe title="文档预览" sandbox="allow-scripts" style="width:100%;height:1000px" srcdoc="${escape(html)}"></iframe><a id="print-link" target="_blank" rel="noopener">打开打印页</a>`
    }));
    await page.goto('/assessment-layout-fixture');
    const frame = page.frames().find(f => f.parentFrame())!;
    const actualScript = await frame.locator('script').textContent();
    const expectedScript = html.match(/<script>([\s\S]*?)<\/script>/)![1];
    expect(actualScript).toBe(expectedScript);
    await expect(frame.locator('html')).toHaveAttribute('data-pagination', 'ready');
    const fontState = await frame.evaluate(() => ({
      loaded: document.fonts.check('600 18pt "Assessment Display"', '月度绩效考核表示例员工'),
      faces: Array.from(document.fonts).filter(font => font.family === 'Assessment Display').map(font => font.status),
      titleFamily: getComputedStyle(document.querySelector('#assessment-pages h1')!).fontFamily,
      titleWeight: getComputedStyle(document.querySelector('#assessment-pages h1')!).fontWeight
    }));
    expect(fontState.loaded).toBe(true);
    expect(fontState.faces.length).toBeGreaterThan(1);
    expect(fontState.faces.every(status => status === 'loaded')).toBe(true);
    expect(fontState.titleFamily).toContain('Assessment Display');
    expect(fontState.titleWeight).toBe('600');
    const pages = frame.locator('#assessment-pages > article');
    const count = await pages.count();
    if (scenario.name === 'normal') expect(count).toBe(3);
    else expect(count).toBeGreaterThan(3);
    for (let i = 0; i < count; i++) {
      const item = pages.nth(i);
      await expect(item.locator('.metadata')).toContainText('2026年9月');
      await expect(item.locator('.metadata')).toContainText('DEMO-PAGES');
      await expect(item.locator('h1')).toHaveText('月度绩效考核表');
      await expect(item.locator('.employee-name')).toHaveText(doc.employee.name);
      await expect(item.locator('.metadata')).not.toContainText(doc.employee.name);
      await expect(item.locator('.section-title')).toContainText((await item.getAttribute('data-section'))!);
      const sizes = await item.evaluate(p => Object.fromEntries(['h1', '.section-title', '.employee-name', '.metadata'].map(selector => [selector, parseFloat(getComputedStyle(p.querySelector(selector)!).fontSize) * 72 / 96])));
      expect(sizes.h1).toBeCloseTo(18, 2);
      expect(sizes['.section-title']).toBeCloseTo(12, 2);
      expect(sizes['.employee-name']).toBeCloseTo(11, 2);
      expect(sizes['.metadata']).toBeCloseTo(9, 2);
      await expect(item.locator('.signatures')).toContainText('员工确认');
      await expect(item.locator('.signatures')).toContainText('公司签字');
      await expect(item.locator('.folio')).toHaveText(`第 ${i + 1} 页 / 共 ${count} 页`);
      const bounds = await item.evaluate(p => {
        const body = p.querySelector('.page-body')!;
        const footer = p.querySelector('.page-footer')!;
        const style = getComputedStyle(p);
        return { overflow: body.scrollHeight - body.clientHeight, bottom: footer.getBoundingClientRect().bottom - p.getBoundingClientRect().bottom, horizontal: p.scrollWidth - p.clientWidth, insetX: parseFloat(style.paddingLeft), insetY: parseFloat(style.paddingTop) };
      });
      // Screen paper includes the same margins supplied by @page when printing.
      expect(bounds.insetX).toBeCloseTo(12 * 96 / 25.4, 1);
      expect(bounds.insetY).toBeCloseTo(10 * 96 / 25.4, 1);
      expect(bounds.overflow).toBeLessThanOrEqual(0);
      expect(bounds.bottom).toBeLessThanOrEqual(1);
      expect(bounds.horizontal).toBeLessThanOrEqual(1);
      if (await item.locator('.assessment-table tbody tr').count()) await expect(item.locator('.assessment-table thead')).toHaveCount(1);
      else await expect(item.locator('.assessment-table')).toHaveCount(0);
    }
    await expect(frame.locator('#assessment-pages .business-total')).toHaveCount(1);
    await expect(frame.locator('#assessment-pages .business-total .weighted')).toHaveText('50');
    const lastBusinessRow = frame.locator('#assessment-pages .business-table tbody tr').last();
    await expect(lastBusinessRow).toHaveClass('total-row business-total');
    if (scenario.name === 'many') {
      const lastTable = frame.locator('#assessment-pages .business-table').last();
      await expect(lastTable.locator('tr[data-record-id="recItem29"]')).toHaveCount(1);
      await expect(lastTable.locator('.business-total')).toHaveCount(1);
    }
    // Compare real rendered alignment and type capacity, not CSS source strings.
    const typography = await frame.locator('.business-table').first().evaluate(table => {
      const headings = Array.from(table.querySelectorAll('.column-labels th'), cell => getComputedStyle(cell).textAlign);
      const cells = Array.from(table.querySelectorAll('tbody td'), cell => parseFloat(getComputedStyle(cell).fontSize));
      return { headings, minimumCellSize: Math.min(...cells) };
    });
    expect(typography.headings).toEqual(Array(10).fill('center'));
    expect(typography.minimumCellSize).toBeGreaterThanOrEqual(9 * 96 / 72);
    const alignments = await frame.locator('#assessment-pages').evaluate(root => ({
      groups: Array.from(root.querySelectorAll('.column-groups th'), cell => getComputedStyle(cell).textAlign),
      values: Array.from(root.querySelectorAll('th, td, .score-summary > *, .result-overview > div'), cell => getComputedStyle(cell).textAlign)
    }));
    expect(alignments.groups.length).toBeGreaterThan(0);
    expect(alignments.values.length).toBeGreaterThan(0);
    expect(alignments.groups.every(value => value === 'center')).toBe(true);
    expect(alignments.values.every(value => value === 'center')).toBe(true);
    const tones = await frame.locator('#assessment-pages').evaluate(root => {
      const rows = Array.from(root.querySelectorAll('.assessment-table tr[data-record-id]'));
      return {
        rows: rows.map(row => ({ id: row.getAttribute('data-record-id'), tone: row.getAttribute('data-row-tone'), color: getComputedStyle(row).backgroundColor })),
        group: getComputedStyle(root.querySelector('.column-groups th')!).backgroundColor,
        heading: getComputedStyle(root.querySelector('.column-labels th')!).backgroundColor
      };
    });
    expect(tones.group).not.toBe(tones.heading);
    expect(tones.group).toBe('rgb(229, 214, 199)');
    expect(tones.heading).toBe('rgb(242, 234, 225)');
    expect(new Set(tones.rows.map(row => row.color)).size).toBe(2);
    for (const row of tones.rows) {
      expect(row.color).not.toBe(tones.heading);
      expect(row.color).not.toBe(tones.group);
      expect(row.color).toBe(row.tone === 'alternate' ? 'rgb(250, 246, 240)' : 'rgb(255, 255, 255)');
      expect(tones.rows.filter(other => other.id === row.id).every(other => other.tone === row.tone)).toBe(true);
    }
    await expect(frame.locator('#assessment-pages .result-table')).toContainText('业务考核总得分');
    await expect(frame.locator('#assessment-pages .result-table')).toContainText('能力与态度评估得分');
    for (const source of doc.items) {
      const parts = await frame.locator(`#assessment-pages tr[data-record-id="${source.recordId}"]`).evaluateAll(rows => rows.map(row => Array.from(row.querySelectorAll('td'), c => c.textContent)));
      expect(parts.map(cells => cells[2]).join('')).toBe(source.rule);
      const sourceCells = await frame.evaluate(id => {
        const template = document.getElementById('assessment-source') as HTMLTemplateElement;
        return Array.from(template.content.querySelector(`tr[data-record-id="${id}"]`)!.querySelectorAll('td'), c => c.textContent);
      }, source.recordId);
      expect(sourceCells.map((_,index) => parts.map(cells => cells[index]).join(''))).toEqual(sourceCells);
      const continued = frame.locator(`#assessment-pages tr[data-record-id="${source.recordId}"][data-continuation]`);
      for (const row of await continued.all()) {
        expect(await row.locator('.ordinal').textContent()).toBe('');
        expect((await row.locator('.number').allTextContents()).every(text => text === '')).toBe(true);
        expect(await row.locator('.ordinal').getAttribute('data-item-number')).toBe(sourceCells[0]);
      }
    }
    if (scenario.long) {
      expect((await frame.locator('#assessment-pages .note-text').allTextContents()).join('')).toBe(doc.items[0].note);
      await expect(frame.locator('#assessment-pages .note-name')).toHaveCount(0);
      const business = frame.locator('#assessment-pages .business-page');
      await expect(business.locator('.business-total')).toHaveCount(1);
      expect(await frame.locator('#assessment-pages tr[data-continuation]').count()).toBeGreaterThan(0);
    }
    // The real exported blob inherits the app's CSP too. Exercise that boundary.
    await page.evaluate(content => {
      const a = document.getElementById('print-link') as HTMLAnchorElement;
      a.href = URL.createObjectURL(new Blob([content], { type: 'text/html' }));
    }, html);
    const popupEvent = page.waitForEvent('popup');
    await page.locator('#print-link').click();
    const popup = await popupEvent;
    await expect(popup.locator('html')).toHaveAttribute('data-pagination', 'ready');
    await expect(popup.locator('#assessment-pages > article')).toHaveCount(count);
    const pdf = await popup.pdf({ path: testInfo.outputPath(`${scenario.name}.pdf`), preferCSSPageSize: true, printBackground: true });
    expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(count);
    await expect(popup.locator('#assessment-pages > article')).toHaveCount(count);
    await popup.close();
  });
}
