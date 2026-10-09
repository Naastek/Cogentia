import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assessmentPaginationScript } from './paginateDocument.js';
import { describe, expect, it } from 'vitest';
import { renderAssessmentDocument } from './renderDocument.js';
import type { AssessmentDocument } from './sourceMapping.js';

const document: AssessmentDocument = {
  personRecordId: 'person-1',
  month: '2026-10',
  employee: { name: '示例员工 <img>', employeeNo: 'DEMO001', department: '市场部', position: '市场运营', hireDate: null },
  items: [
    { recordId: 'business-1', dimension: '业务考核', name: '短视频发布', rule: '完成 < 100 & 100% >', maxScore: 120, weight: 0.2, target: 100, actual: 40, dataScore: 48, evaluationScore: 72, totalScore: 48, weightedScore: 9.6, note: '以来源规则为准', output: '被考核人交付 <script>成果</script>' },
    { recordId: 'business-2', dimension: '业务考核', name: '试行指标', rule: '暂不计入', maxScore: 120, weight: 0, target: null, actual: null, dataScore: null, evaluationScore: null, totalScore: null, weightedScore: null, note: null },
    { recordId: 'ability-1', dimension: '能力与态度', name: '学习能力', rule: '主管评分', maxScore: 120, weight: 0.1, target: null, actual: null, dataScore: null, evaluationScore: 0, totalScore: 0, weightedScore: 0, note: null }
  ],
  finalScore: 90,
  businessScore: 48,
  abilityScore: 0,
  weightTotal: 1,
  readyToArchive: true,
  issues: ['待补评分']
};

describe('renderAssessmentDocument', () => {
  it.each(['业务考核', '能力与态度'] as const)('formats forty normalized weights as 100%% in %s totals', (dimension) => {
    const items = Array.from({ length: 40 }, (_, index) => ({
      ...document.items[0], recordId: `weight-${index}`, dimension, weight: 0.025
    }));
    expect(items.reduce((sum, item) => sum + item.weight, 0)).toBeGreaterThan(1);
    const html = renderAssessmentDocument({ ...document, items, weightTotal: items.reduce((sum, item) => sum + item.weight, 0) });
    expect(html).toContain('<td>最终加权总分</td><td>90</td><td>100%</td>');
    expect(html.match(/<td class="number">2\.5%<\/td>/g)).toHaveLength(40);
    if (dimension === '业务考核') {
      expect(html).toContain('<td colspan="4">Total</td><td class="number">100%</td>');
      expect(html).toContain('<td>业务考核总得分</td><td>48</td><td>100%</td>');
    } else {
      expect(html).toContain('<b>权重合计</b><strong>100%</strong>');
      expect(html).toContain('<td>能力与态度评估得分</td><td>0</td><td>100%</td>');
    }
  });

  it('preserves invalid dimension weights and does not reinterpret totals above 100%', () => {
    const missing = renderAssessmentDocument({ ...document, items: [{ ...document.items[0], weight: Number.NaN }] });
    expect(missing).toContain('<td colspan="4">Total</td><td class="number">/</td>');
    const excess = renderAssessmentDocument({ ...document, items: [
      { ...document.items[0], weight: 0.6 }, { ...document.items[1], weight: 0.6 }
    ] });
    expect(excess).toContain('<td colspan="4">Total</td><td class="number">120%</td>');
  });

  it('leaves the employee number blank in every printed section without exposing the record ID', () => {
    const html = renderAssessmentDocument({ ...document, employee: { ...document.employee, employeeNo: '' } });
    expect(html.match(/<th>员工编号<\/th><td><\/td>/g)).toHaveLength(3);
    expect(html).not.toContain(document.personRecordId);
    expect(html).not.toContain('DEMO001');
  });

  it('builds a self-contained three-section print document and preserves source score semantics', () => {
    const html = renderAssessmentDocument(document);
    expect(html).toContain('@page { size: A4 landscape');
    expect(html).toContain('page-break-before: always');
    expect(html).toContain('font-size: 8.5pt');
    expect(html).toContain('font-size: 9pt');
    expect(html.match(/<script>/g)).toHaveLength(1);
    const hash = createHash('sha256').update(assessmentPaginationScript).digest('base64');
    expect(html).toContain(`sha256-${hash}`);
    expect(readFileSync('../frontend/nginx.conf', 'utf8')).toContain(`'sha256-${hash}'`);
    expect(html).toContain("default-src &#39;none&#39;");
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toContain('业务考核');
    expect(html).toContain('能力与态度');
    expect(html).toContain('考核结果');
    expect((html.match(/class="signature"><span>员工签字/g) ?? [])).toHaveLength(3);
    expect((html.match(/class="signature"><span>公司签字/g) ?? [])).toHaveLength(3);
    expect(html).toContain('2026年10月');
    expect(html).toContain('<td class="output">被考核人交付 &lt;script&gt;成果&lt;/script&gt;</td><td class="number total">48</td><td class="number weighted">9.6</td>');
    expect(html).toContain('<td class="number">0</td><td class="number total">0</td>');
    expect(html).toContain('<td class="number">20%</td>');
    expect(html).toContain('<td class="number">0%</td>');
    expect(html).toContain('<tr class="total-row business-total"><td colspan="4">Total</td><td class="number">20%</td><td colspan="4">业务考核总得分</td><td class="number weighted">48</td></tr>');
    expect(html).toContain('<strong>10%</strong>');
    expect(html).toContain('<td>业务考核总得分</td><td>48</td><td>20%</td>');
    expect(html).toContain('<td>能力与态度评估得分</td><td>0</td><td>10%</td>');
    expect(html).toContain('>合格</strong>');
    expect(html).not.toContain('待补评分');
    const business = html.match(/<article class="print-page business-page">([\s\S]*?)<\/article>/)![1];
    expect(business).toContain('<th>结果产出</th><th>单项总分</th>');
    expect(business).not.toContain('<th>评价分</th>');
    expect(business).not.toContain('数据类');
    expect(business).not.toContain('<th>总分</th>');
    expect(business.match(/被考核人交付/g)).toHaveLength(1);
  });

  it('groups columns for monthly planning and evaluation without a visible ordinal label', () => {
    const html = renderAssessmentDocument(document);
    expect(html).toContain('colspan="5" scope="colgroup">月初项目');
    expect(html).toContain('colspan="4" scope="colgroup">月末评价');
    expect(html).toContain('<th aria-label="计数"></th>');
    expect(html).not.toContain('<th>序号</th>');
    expect(html).toContain('<td class="item-name"><span>短视频发布</span></td>');
  });

  it('escapes all supplied strings and displays an empty total as unfilled without a failing grade', () => {
    const html = renderAssessmentDocument({ ...document, finalScore: null, readyToArchive: false });
    expect(html).toContain('示例员工 &lt;img&gt;');
    expect(html).toContain('完成 &lt; 100 &amp; 100% &gt;');
    expect(html).not.toContain('<img>');
    expect(html).not.toContain('>合格</strong>');
    expect(html).not.toContain('>不合格</strong>');
    expect(html).toContain('<span>最终加权总分</span><strong>未填写</strong>');
    const legacy = renderAssessmentDocument({ ...document, finalScore: null, readyToArchive: false }, true);
    expect(legacy.includes('<span>最终加权总分</span><strong>0</strong>')).toBe(true);
    expect(legacy.includes('单项总分未填写按 0 分计')).toBe(true);
  });

  it('uses page-safe print rules without fixed-height clipping', () => {
    const html = renderAssessmentDocument(document);
    expect(html).toContain('break-inside: avoid; page-break-inside: avoid;');
    expect(html).toContain('.signatures { display: grid;');
    const pageRule = html.match(/\.print-page \{([^}]+)\}/)?.[1] ?? '';
    expect(pageRule).toContain('height: 210mm');
    expect(pageRule).toContain('width: 297mm');
    expect(pageRule).toContain('padding: 10mm 12mm');
    expect(html).toContain('.print-page { width: 273mm; height: 190mm; padding: 0;');
    expect(html).toContain('<template id="assessment-source">');
    expect(html).toContain("document.fonts.load('600 18pt \"Assessment Display\"'");
    expect(html).toContain('.then(() => document.fonts.ready).then(paginate)');
    expect(html).toContain('font-src data:');
    expect(html).toContain('data:font/woff2;base64,');
    expect(Buffer.byteLength(html)).toBeLessThan(1_500_000);
    expect(html).not.toMatch(/overflow:\s*hidden/);
  });
});
