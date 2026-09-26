import { withAssessmentZeroScores } from './scoreCompatibility.js';
import { createHash } from 'node:crypto';
import { assessmentPaginationScript } from './paginateDocument.js';
import type { AssessmentDocument } from './sourceMapping.js';

type AssessmentItem = AssessmentDocument['items'][number];

const hasValue = (value: unknown): boolean => value !== null && value !== undefined && value !== '';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function slashWhenMissing(value: unknown): string {
  return hasValue(value) ? escapeHtml(value) : '/';
}

function blankWhenMissing(value: unknown): string {
  return hasValue(value) ? escapeHtml(value) : '';
}

function percentageWhenMissing(value: unknown): string {
  if (!hasValue(value)) return '/';
  if (typeof value === 'string' && value.trim().endsWith('%')) return escapeHtml(value.trim());
  const fraction = weightFraction(value);
  if (fraction === null) return escapeHtml(value);
  const percent = fraction * 100;
  return `${escapeHtml(Number(percent.toPrecision(12)))}%`;
}

function monthLabel(month: string): string {
  const matched = /^(\d{4})-(\d{1,2})$/.exec(month);
  return matched ? `${matched[1]}年${Number(matched[2])}月` : month;
}

function numericValue(value: unknown): number | null {
  if (!hasValue(value)) return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function weightFraction(value: unknown): number | null {
  if (!hasValue(value)) return null;
  if (typeof value === 'string' && value.trim().endsWith('%')) {
    const percentage = Number(value.trim().slice(0, -1));
    return Number.isFinite(percentage) ? percentage / 100 : null;
  }
  const numeric = numericValue(value);
  if (numeric === null) return null;
  return Math.abs(numeric) <= 1 ? numeric : numeric / 100;
}

function dimensionWeight(items: AssessmentItem[]): number | null {
  let total = 0;
  for (const item of items) {
    const weight = weightFraction(item.weight);
    if (weight === null) return null;
    total += weight;
  }
  return total;
}

function metadata(document: AssessmentDocument): string {
  const { employee } = document;
  const cells = [
    ['考核月份', monthLabel(document.month)],
    ['被考核人', employee.name],
    ['组织（部门）', employee.department],
    ['职位', employee.position],
    ['员工编号', employee.employeeNo],
    ['入职日期', employee.hireDate]
  ];
  return `<table class="metadata"><tbody><tr>${cells.slice(0, 3).map(([label, value]) => `<th>${escapeHtml(label)}</th><td>${blankWhenMissing(value)}</td>`).join('')}</tr><tr>${cells.slice(3).map(([label, value]) => `<th>${escapeHtml(label)}</th><td>${blankWhenMissing(value)}</td>`).join('')}</tr></tbody></table>`;
}

function signatureBlock(): string {
  return `<section class="signatures" aria-label="签字确认"><div class="signature"><span>员工确认</span><i></i></div><div class="signature"><span>公司签字</span><i></i></div></section>`;
}

function sectionHeader(document: AssessmentDocument, title: string, pageNumber: number): string {
  return `<header class="page-header"><div><p class="eyebrow">月度绩效考核表</p><h1>${escapeHtml(title)}</h1></div><p class="folio">${String(pageNumber).padStart(2, '0')}</p></header>${metadata(document)}`;
}

function itemRow(item: AssessmentItem, index: number, mode: 'business' | 'ability'): string {
  const evaluationScore = hasValue(item.dataScore) ? '/' : slashWhenMissing(item.evaluationScore);
  const common = `<td class="ordinal">${index + 1}</td><td class="item-name">${blankWhenMissing(item.name)}</td><td class="rule">${blankWhenMissing(item.rule)}</td><td class="number">${slashWhenMissing(item.maxScore)}</td><td class="number">${percentageWhenMissing(item.weight)}</td>`;
  if (mode === 'ability') {
    return `<tr data-record-id="${escapeHtml(item.recordId)}">${common}<td class="number">${evaluationScore}</td><td class="number total">${slashWhenMissing(item.totalScore)}</td><td class="number weighted">${slashWhenMissing(item.weightedScore)}</td></tr>`;
  }
  return `<tr data-record-id="${escapeHtml(item.recordId)}">${common}<td class="number">${slashWhenMissing(item.target)}</td><td class="number">${slashWhenMissing(item.actual)}</td><td class="output">${blankWhenMissing(item.output)}</td><td class="number total">${slashWhenMissing(item.totalScore)}</td><td class="number weighted">${slashWhenMissing(item.weightedScore)}</td></tr>`;
}

function notes(items: AssessmentItem[], includeOutput = true): string {
  const entries = items
    .map((item, index) => ({ index: index + 1, name: item.name, note: item.note, output: includeOutput ? item.output : null }))
    .filter(({ note, output }) => hasValue(note) || hasValue(output));
  if (entries.length === 0) return '';
  return `<section class="notes"><h2>${includeOutput ? '结果产出与评分注释' : '评分注释'}</h2><ol style="list-style:none;padding-left:0">${entries.map(({ index, name, note, output }) => `<li><b>${index}. ${blankWhenMissing(name)}</b><span class="note-text">${hasValue(output) ? `结果产出：${blankWhenMissing(output)}` : ''}${hasValue(output) && hasValue(note) ? '<br>' : ''}${hasValue(note) ? `评分注释：${blankWhenMissing(note)}` : ''}</span></li>`).join('')}</ol></section>`;
}

function scoreSummary(label: string, weight: unknown, score: unknown): string {
  return `<section class="score-summary"><span>${escapeHtml(label)}</span><b>权重合计</b><strong>${percentageWhenMissing(weight)}</strong><b>本维度得分</b><strong>${blankWhenMissing(score)}</strong></section>`;
}

function businessSection(document: AssessmentDocument): string {
  const items = document.items.filter((item) => item.dimension === '业务考核');
  return `<article class="print-page business-page">${sectionHeader(document, '业务考核', 1)}<table class="assessment-table business-table"><thead><tr><th>序号</th><th>考核项目</th><th>目标与评价规则</th><th>满分</th><th>权重</th><th>目标值</th><th>完成值</th><th>结果产出</th><th>单项总分</th><th class="weighted">加权分</th></tr></thead><tbody>${items.map((item, index) => itemRow(item, index, 'business')).join('')}<tr class="total-row business-total"><td colspan="4">Total</td><td class="number">${percentageWhenMissing(dimensionWeight(items))}</td><td colspan="4">业务考核总得分</td><td class="number weighted">${blankWhenMissing(document.businessScore)}</td></tr></tbody></table>${notes(items, false)}<p class="rule-note">单项总分与加权分按来源记录展示；单项总分未填写按 0 分计，目标值、完成值未填写时以“/”表示。</p>${signatureBlock()}</article>`;
}

function abilitySection(document: AssessmentDocument): string {
  const items = document.items.filter((item) => item.dimension === '能力与态度');
  return `<article class="print-page ability-page">${sectionHeader(document, '能力与态度', 2)}<table class="assessment-table ability-table"><thead><tr><th>序号</th><th>考核项目</th><th>目标与评价规则</th><th>满分</th><th>权重</th><th>评价分</th><th>总分</th><th class="weighted">加权分</th></tr></thead><tbody>${items.map((item, index) => itemRow(item, index, 'ability')).join('')}</tbody></table>${notes(items)}<p class="rule-note">本页为非数量型指标，目标值、完成值及数据类计算结果不适用；评价分与总分按来源记录展示。</p>${scoreSummary('能力与态度', dimensionWeight(items), document.abilityScore)}${signatureBlock()}</article>`;
}

function resultSection(document: AssessmentDocument): string {
  const finalScore = blankWhenMissing(document.finalScore);
  const finalScoreNumber = numericValue(document.finalScore);
  const grade = finalScoreNumber !== null ? (finalScoreNumber >= 90 ? '合格' : '不合格') : '';
  const businessItems = document.items.filter((item) => item.dimension === '业务考核');
  const abilityItems = document.items.filter((item) => item.dimension === '能力与态度');
  return `<article class="print-page result-page">${sectionHeader(document, '考核结果', 3)}<section class="result-overview"><div><span>最终加权总分</span><strong>${finalScore}</strong></div><div><span>考核等级</span><strong>${grade}</strong></div></section><table class="result-table"><thead><tr><th>考核维度</th><th>考核得分</th><th>权重合计</th></tr></thead><tbody><tr><td>业务考核总得分</td><td>${blankWhenMissing(document.businessScore)}</td><td>${percentageWhenMissing(dimensionWeight(businessItems))}</td></tr><tr><td>能力与态度评估得分</td><td>${blankWhenMissing(document.abilityScore)}</td><td>${percentageWhenMissing(dimensionWeight(abilityItems))}</td></tr><tr class="total-row"><td>最终加权总分</td><td>${finalScore}</td><td>${percentageWhenMissing(document.weightTotal)}</td></tr></tbody></table><section class="distribution"><h2>判定与发放标准</h2><table><thead><tr><th>最终加权总分</th><th>考核等级</th><th>发放标准</th></tr></thead><tbody><tr><td>100 分及以上</td><td>合格</td><td>按 100% 发放</td></tr><tr><td>90 分至不足 100 分</td><td>合格</td><td>按 85% 发放</td></tr><tr><td>不足 90 分</td><td>不合格</td><td>不发放</td></tr></tbody></table></section><p class="archive-note">员工及公司签字确认后，由人事留存归档。</p>${signatureBlock()}</article>`;
}

/** Produces print-ready, self-contained HTML. Source text is escaped before insertion. */
export function renderAssessmentDocument(input: AssessmentDocument): string {
  const document = withAssessmentZeroScores(input);
  const scriptHash = createHash('sha256').update(assessmentPaginationScript).digest('base64');
  const policy = `default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeHtml(policy)}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(document.employee.name)}${escapeHtml(monthLabel(document.month))}绩效考核表</title><style>
@page { size: A4 landscape; margin: 10mm 12mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #f4f7f9; color: #172b3a; font-family: "Noto Sans SC", "PingFang SC", "Microsoft YaHei", Arial, sans-serif; font-size: 10pt; line-height: 1.5; }
.print-page { width: 297mm; height: 210mm; margin: 0 auto 24px; padding: 10mm 12mm; background: #fff; outline: 1px solid #c8d2da; display: flex; flex-direction: column; break-before: page; page-break-before: always; }
.page-body { flex: 1; min-height: 0; }
.print-page > .page-header, .print-page > .metadata, .print-page > .signatures { flex-shrink: 0; }
#print-document { font: inherit; padding: 8px 16px; cursor: pointer; }
.print-toolbar { margin: 12px auto; width: 297mm; }
#pagination-status { padding: 16px; }
#assessment-pages { padding: 16px; width: max-content; min-width: 100%; }
.notes[data-continuation] b::after { content: "（续）"; }
tr[data-continuation] .ordinal::after { content: attr(data-item-number) "续"; font-size: 8pt; color: #4b6478; }
.print-page:first-of-type { break-before: auto; page-break-before: auto; }
.page-header { display: flex; justify-content: space-between; align-items: end; border-bottom: .6pt solid #708896; padding-bottom: 10px; margin-bottom: 12px; }
.eyebrow { margin: 0 0 2px; font-size: 9pt; font-weight: 500; color: #4b6478; }
h1 { overflow-wrap: anywhere; margin: 0; font-size: 23pt; line-height: 1.25; }
.folio { margin: 0; white-space: nowrap; color: #4b6478; font-size: 9pt; font-weight: 500; }
table { width: 100%; border-collapse: collapse; }
.metadata { margin-bottom: 16px; border-bottom: .4pt solid #aebec8; font-size: 9.5pt; }
.metadata th, .metadata td { padding: 5px 8px; text-align: left; vertical-align: top; }
.metadata th { width: 10%; white-space: nowrap; color: #456072; font-weight: 500; }
.metadata td { overflow-wrap: anywhere; width: 23.33%; min-height: 18px; }
.metadata tr:last-child > * { padding-bottom: 9px; }
.assessment-table { table-layout: fixed; border-top: .6pt solid #173a56; border-bottom: .6pt solid #173a56; font-size: 9.5pt; line-height: 1.5; }
.assessment-table thead { display: table-header-group; background: #edf1f4; color: #172b3a; }
.assessment-table th { padding: 8px 6px; font-size: 9pt; line-height: 1.4; font-weight: 700; text-align: left; border-bottom: .6pt solid #aebec8; }
.assessment-table td { padding: 8px 6px; vertical-align: top; border-top: .4pt solid #d7e0e6; overflow-wrap: anywhere; }
.assessment-table tr { break-inside: avoid; page-break-inside: avoid; }
.assessment-table .ordinal, .assessment-table .number { text-align: right; white-space: normal; }
.assessment-table .item-name { font-weight: 700; }
.assessment-table .rule { color: #324c5e; }
.assessment-table th:nth-child(n+4), .result-table th:nth-child(n+2) { text-align: right; }
.business-table th:nth-child(8) { text-align: left; }
.assessment-table th:first-child { text-align: right; }
.assessment-table td.weighted { font-weight: 700; }
.number, .result-table td:nth-child(n+2), .score-summary strong, .result-overview strong { font-variant-numeric: tabular-nums; }
.assessment-table .output { white-space: pre-wrap; }
.business-table th:nth-child(1) { width: 4%; }.business-table th:nth-child(2) { width: 13%; }.business-table th:nth-child(3) { width: 23%; }.business-table th:nth-child(4) { width: 5%; }.business-table th:nth-child(5) { width: 6%; }.business-table th:nth-child(6), .business-table th:nth-child(7) { width: 7%; }.business-table th:nth-child(8) { width: 19%; }.business-table th:nth-child(9), .business-table th:nth-child(10) { width: 8%; }
.ability-table th:nth-child(1) { width: 5%; }.ability-table th:nth-child(2) { width: 15%; }.ability-table th:nth-child(3) { width: 45%; }.ability-table th:nth-child(4), .ability-table th:nth-child(5), .ability-table th:nth-child(6), .ability-table th:nth-child(7), .ability-table th:nth-child(8) { width: 7%; }
.score-summary { display: grid; grid-template-columns: 1.7fr .8fr .55fr .9fr .75fr; align-items: center; min-height: 35px; border-bottom: .6pt solid #aebec8; background: #edf1f4; font-size: 9.5pt; }
.score-summary > * { padding: 7px 9px; }.score-summary span { font-weight: 700; }.score-summary b { color: #456072; font-size: 9pt; }.score-summary strong { text-align: right; font-size: 11pt; }
.notes { margin-top: 16px; font-size: 9.5pt; }.notes h2, .distribution h2 { margin: 0 0 5px; font-size: 10pt; }.notes ol { margin: 0; padding-left: 0; list-style: none; }.notes li { margin: 6px 0; }.notes b { margin-right: 6px; }
.rule-note, .archive-note { margin: 10px 0 0; color: #4b6478; font-size: 8.5pt; }
.signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 18mm; margin-top: 18px; break-inside: avoid; page-break-inside: avoid; }.signature { display: grid; grid-template-columns: 28mm 1fr; align-items: end; border-bottom: .6pt solid #708896; min-height: 34px; }.signature span { color: #456072; font-weight: 700; }.signature i { display: block; height: 30px; }
.result-overview { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin: 4px 0 20px; }.result-overview > div { padding: 8px 0 12px; border-bottom: .6pt solid #aebec8; }.result-overview span { display: block; color: #456072; font-size: 10pt; font-weight: 700; }.result-overview strong { display: block; margin-top: 4px; font-size: 30pt; line-height: 1.1; }
.result-table, .distribution table { border-top: .6pt solid #173a56; border-bottom: .6pt solid #173a56; }.result-table th, .distribution th { padding: 8px; background: #edf1f4; color: #172b3a; text-align: left; font-size: 9pt; }.result-table td, .distribution td { padding: 9px; border-top: .4pt solid #d7e0e6; }.result-table td:nth-child(n+2) { text-align: right; }.total-row { background: #edf1f4; font-weight: 700; }.total-row td { border-top: .6pt solid #708896; }.distribution { margin-top: 22px; }.distribution h2 { font-size: 12pt; }.distribution th, .distribution td { text-align: left; }
@media print { html, body { background: #fff; } #assessment-pages { padding: 0; min-width: 0; width: auto; } .print-page { width: 273mm; height: 190mm; padding: 0; margin: 0; outline: none; box-shadow: none; } .print-toolbar { display: none; } }
</style></head><body><div class="print-toolbar" hidden><button id="print-document" disabled>打印 / 另存为 PDF</button></div><p id="pagination-status" role="status">正在排版，请稍候。</p><noscript>需要启用 JavaScript 才能完成分页并打印文档。</noscript><main id="assessment-pages"></main><template id="assessment-source">${businessSection(document)}${abilitySection(document)}${resultSection(document)}</template><script>${assessmentPaginationScript}</script></body></html>`;
}
