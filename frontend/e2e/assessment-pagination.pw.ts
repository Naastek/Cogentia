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
for (const scenario of [{ name: 'normal', count: 5, long: false }, { name: 'many', count: 30, long: false }, { name: 'long', count: 1, long: true }]) {
  test(`assessment pagination: ${scenario.name}, production CSP, preview and PDF agree`, async ({ page }, testInfo) => {
    const doc = fixture(scenario.count, scenario.long);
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
    const pages = frame.locator('#assessment-pages > article');
    const count = await pages.count();
    if (scenario.name === 'normal') expect(count).toBe(3);
    else expect(count).toBeGreaterThan(3);
    for (let i = 0; i < count; i++) {
      const item = pages.nth(i);
      await expect(item.locator('.metadata')).toContainText('2026年9月');
      await expect(item.locator('.metadata')).toContainText('DEMO-PAGES');
      await expect(item.locator('.signatures')).toContainText('员工确认');
      await expect(item.locator('.signatures')).toContainText('公司签字');
      await expect(item.locator('.folio')).toHaveText(`第 ${i + 1} 页 / 共 ${count} 页`);
      const bounds = await item.evaluate(p => {
        const body = p.querySelector('.page-body')!;
        const footer = p.querySelector('.signatures')!;
        const style = getComputedStyle(p);
        return { overflow: body.scrollHeight - body.clientHeight, bottom: footer.getBoundingClientRect().bottom - p.getBoundingClientRect().bottom, horizontal: p.scrollWidth - p.clientWidth, insetX: parseFloat(style.paddingLeft), insetY: parseFloat(style.paddingTop) };
      });
      // Screen paper includes the same margins supplied by @page when printing.
      expect(bounds.insetX).toBeCloseTo(12 * 96 / 25.4, 1);
      expect(bounds.insetY).toBeCloseTo(10 * 96 / 25.4, 1);
      expect(bounds.overflow).toBeLessThanOrEqual(0);
      expect(bounds.bottom).toBeLessThanOrEqual(1);
      expect(bounds.horizontal).toBeLessThanOrEqual(1);
      if (await item.getAttribute('data-section') !== '考核结果') await expect(item.locator('thead')).toHaveCount(1);
    }
    await expect(frame.locator('#assessment-pages .business-total')).toHaveCount(1);
    await expect(frame.locator('#assessment-pages .business-total .weighted')).toHaveText('50');
    const lastBusinessRow = frame.locator('#assessment-pages .business-table tbody tr').last();
    await expect(lastBusinessRow).toHaveClass('total-row business-total');
    if (scenario.name === 'many') {
      const lastTable = frame.locator('#assessment-pages .business-table').last();
      await expect(lastTable.locator('tbody tr')).toHaveCount(2);
      await expect(lastTable.locator('tbody tr').first()).toHaveAttribute('data-record-id', 'recItem29');
    }
    // Compare real rendered alignment and type capacity, not CSS source strings.
    const typography = await frame.locator('.business-table').first().evaluate(table => {
      const headings = Array.from(table.querySelectorAll('th'), cell => getComputedStyle(cell).textAlign);
      const cells = Array.from(table.querySelectorAll('tbody td'), cell => parseFloat(getComputedStyle(cell).fontSize));
      return { headings, minimumCellSize: Math.min(...cells) };
    });
    expect(typography.headings).toEqual(['right', 'left', 'left', 'right', 'right', 'right', 'right', 'left', 'right', 'right']);
    expect(typography.minimumCellSize).toBeGreaterThanOrEqual(9 * 96 / 72);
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
    }
    if (scenario.long) {
      expect((await frame.locator('#assessment-pages .note-text').allTextContents()).join('')).toBe(`评分注释：${doc.items[0].note}`);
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
