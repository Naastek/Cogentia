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
    { recordId: 'business-1', dimension: '业务考核', name: '短视频发布', rule: '完成 < 100 & 100% >', maxScore: 120, weight: 0.2, target: 100, actual: 40, dataScore: 48, evaluationScore: 72, totalScore: 48, weightedScore: 9.6, note: '以来源规则为准' },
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
    expect(html).toContain('.assessment-table th.weighted { background: #fff3cd; color: #173a56; }');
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
    expect((html.match(/class="signature"><span>员工确认/g) ?? [])).toHaveLength(3);
    expect((html.match(/class="signature"><span>公司签字/g) ?? [])).toHaveLength(3);
    expect(html).toContain('2026年10月');
    expect(html).toContain('>48</td><td class="number">/</td><td class="number total">48</td><td class="number weighted">9.6</td>');
    expect(html).toContain('<td class="number">/</td><td class="number total">48</td>');
    expect(html).toContain('<td class="number">0</td><td class="number total">0</td>');
    expect(html).toContain('<td class="number">20%</td>');
    expect(html).toContain('<td class="number">0%</td>');
    expect(html).toContain('<strong>20%</strong>');
    expect(html).toContain('<strong>10%</strong>');
    expect(html).toContain('<td>业务考核</td><td>48</td><td>20%</td>');
    expect(html).toContain('<td>能力与态度</td><td>0</td><td>10%</td>');
    expect(html).toContain('>合格</strong>');
    expect(html).not.toContain('待补评分');
  });

  it('escapes all supplied strings and leaves an unfinished final outcome blank', () => {
    const html = renderAssessmentDocument({ ...document, finalScore: null, readyToArchive: false });
    expect(html).toContain('示例员工 &lt;img&gt;');
    expect(html).toContain('完成 &lt; 100 &amp; 100% &gt;');
    expect(html).not.toContain('<img>');
    expect(html).not.toContain('>合格</strong>');
    expect(html).not.toContain('>不合格</strong>');
  });

  it('uses page-safe print rules without fixed-height clipping', () => {
    const html = renderAssessmentDocument(document);
    expect(html).toContain('break-inside: avoid; page-break-inside: avoid;');
    expect(html).toContain('.signatures { display: grid;');
    const pageRule = html.match(/\.print-page \{([^}]+)\}/)?.[1] ?? '';
    expect(pageRule).toContain('height: 190mm');
    expect(pageRule).toContain('width: 273mm');
    expect(html).toContain('<template id="assessment-source">');
    expect(html).toContain('document.fonts.ready.then(paginate)');
    expect(html).not.toMatch(/overflow:\s*hidden/);
  });
});
