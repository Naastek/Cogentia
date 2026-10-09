import { withAssessmentZeroScores } from './scoreCompatibility.js';
import { createHash } from 'node:crypto';
import { assessmentDisplayFontStyles } from './displayFonts.js';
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
  return percentageFromFraction(fraction);
}

// Dimension totals are already fractions; never infer their units again.
function percentageFromFraction(fraction: number | null): string {
  if (fraction === null) return '/';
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
    ['组织（部门）', employee.department],
    ['职位', employee.position],
    ['员工编号', employee.employeeNo],
    ['入职日期', employee.hireDate]
  ];
  return `<table class="metadata"><tbody><tr>${cells.map(([label, value]) => `<th>${escapeHtml(label)}</th><td>${blankWhenMissing(value)}</td>`).join('')}</tr></tbody></table>`;
}

function signatureBlock(): string {
  return `<footer class="page-footer"><section class="signatures" aria-label="签字"><div class="signature"><span>员工签字</span><i></i></div><div class="signature"><span>公司签字</span><i></i></div></section><p class="folio"></p></footer>`;
}

function sectionHeader(document: AssessmentDocument, title: string): string {
  return `<header class="page-header"><h1>月度绩效考核表</h1><p class="employee-name">${escapeHtml(document.employee.name)}</p></header>${metadata(document)}<h2 class="section-title">${escapeHtml(title)}</h2>`;
}

function itemRow(item: AssessmentItem, index: number, mode: 'business' | 'ability', legacy: boolean): string {
  const score = (value: unknown) => legacy ? slashWhenMissing(value) : hasValue(value) ? escapeHtml(value) : '未填写';
  const evaluationScore = hasValue(item.dataScore) ? '/' : score(item.evaluationScore);
  const common = `<td class="ordinal">${index + 1}</td><td class="item-name"><span>${blankWhenMissing(item.name)}</span></td><td class="rule">${blankWhenMissing(item.rule)}</td><td class="number">${slashWhenMissing(item.maxScore)}</td><td class="number">${percentageWhenMissing(item.weight)}</td>`;
  if (mode === 'ability') {
    return `<tr data-record-id="${escapeHtml(item.recordId)}" data-row-tone="${index % 2 ? 'alternate' : 'base'}">${common}<td class="number">${evaluationScore}</td><td class="number total">${score(item.totalScore)}</td><td class="number weighted">${score(item.weightedScore)}</td></tr>`;
  }
  return `<tr data-record-id="${escapeHtml(item.recordId)}" data-row-tone="${index % 2 ? 'alternate' : 'base'}">${common}<td class="number">${slashWhenMissing(item.target)}</td><td class="number">${slashWhenMissing(item.actual)}</td><td class="output">${blankWhenMissing(item.output)}</td><td class="number total">${score(item.totalScore)}</td><td class="number weighted">${score(item.weightedScore)}</td></tr>`;
}

function notes(items: AssessmentItem[], includeOutput = true): string {
  const entries = items
    .map((item, index) => ({ index: index + 1, note: item.note, output: includeOutput ? item.output : null }))
    .filter(({ note, output }) => hasValue(note) || hasValue(output));
  if (entries.length === 0) return '';
  return `<section class="notes"><h2>${includeOutput ? '结果产出与评分注释' : '评分注释'}</h2><ol style="list-style:none;padding-left:0">${entries.map(({ index, note, output }) => `<li><b>${index}.</b><span class="note-text">${hasValue(output) ? `结果产出：${blankWhenMissing(output)}` : ''}${hasValue(output) && hasValue(note) ? '；' : ''}${hasValue(note) ? `${hasValue(output) ? '评分注释：' : ''}${blankWhenMissing(note)}` : ''}</span></li>`).join('')}</ol></section>`;
}

function scoreSummary(label: string, weight: number | null, score: unknown, legacy: boolean): string {
  return `<section class="score-summary"><span>${escapeHtml(label)}</span><b>权重合计</b><strong>${percentageFromFraction(weight)}</strong><b>本维度得分</b><strong>${hasValue(score) || legacy ? blankWhenMissing(score) : '未填写'}</strong></section>`;
}

function businessSection(document: AssessmentDocument, legacy: boolean): string {
  const score = (value: unknown) => hasValue(value) || legacy ? blankWhenMissing(value) : '未填写';
  const items = document.items.filter((item) => item.dimension === '业务考核');
  return `<article class="print-page business-page">${sectionHeader(document, '业务考核')}<table class="assessment-table business-table"><colgroup><col style="width:7mm"><col style="width:55mm"><col style="width:64mm"><col style="width:12mm"><col style="width:12mm"><col style="width:20mm"><col style="width:18mm"><col style="width:47mm"><col style="width:20mm"><col style="width:18mm"></colgroup><thead><tr class="column-groups"><th aria-label="计数"></th><th colspan="5" scope="colgroup">月初项目</th><th colspan="4" scope="colgroup">月末评价</th></tr><tr class="column-labels"><th aria-label="计数"></th><th>考核项目</th><th>目标与评价规则</th><th>满分</th><th>权重</th><th>目标值</th><th>完成值</th><th>结果产出</th><th>单项总分</th><th class="weighted">加权分</th></tr></thead><tbody>${items.map((item, index) => itemRow(item, index, 'business', legacy)).join('')}<tr class="total-row business-total"><td colspan="4">Total</td><td class="number">${percentageFromFraction(dimensionWeight(items))}</td><td colspan="4">业务考核总得分</td><td class="number weighted">${score(document.businessScore)}</td></tr></tbody></table>${notes(items, false)}<p class="rule-note">单项总分与加权分按来源记录展示；${legacy ? '单项总分未填写按 0 分计' : '分数未填写时标记为“未填写”，不计作零分'}，目标值、完成值未填写时以“/”表示。</p>${signatureBlock()}</article>`;
}

function abilitySection(document: AssessmentDocument, legacy: boolean): string {
  const items = document.items.filter((item) => item.dimension === '能力与态度');
  return `<article class="print-page ability-page">${sectionHeader(document, '能力与态度')}<table class="assessment-table ability-table"><colgroup><col style="width:2%"><col style="width:23%"><col style="width:45%"><col style="width:5%"><col style="width:5%"><col style="width:6%"><col style="width:7%"><col style="width:7%"></colgroup><thead><tr class="column-groups"><th aria-label="计数"></th><th colspan="4" scope="colgroup">月初项目</th><th colspan="3" scope="colgroup">月末评价</th></tr><tr class="column-labels"><th aria-label="计数"></th><th>考核项目</th><th>目标与评价规则</th><th>满分</th><th>权重</th><th>评价分</th><th>总分</th><th class="weighted">加权分</th></tr></thead><tbody>${items.map((item, index) => itemRow(item, index, 'ability', legacy)).join('')}</tbody></table>${notes(items)}<p class="rule-note">本页为非数量型指标，目标值、完成值及数据类计算结果不适用；评价分与总分按来源记录展示。</p>${scoreSummary('能力与态度', dimensionWeight(items), document.abilityScore, legacy)}${signatureBlock()}</article>`;
}

function resultSection(document: AssessmentDocument, legacy: boolean): string {
  const score = (value: unknown) => hasValue(value) || legacy ? blankWhenMissing(value) : '未填写';
  const finalScore = score(document.finalScore);
  const finalScoreNumber = numericValue(document.finalScore);
  const grade = finalScoreNumber !== null ? (finalScoreNumber >= 90 ? '合格' : '不合格') : '';
  const businessItems = document.items.filter((item) => item.dimension === '业务考核');
  const abilityItems = document.items.filter((item) => item.dimension === '能力与态度');
  return `<article class="print-page result-page">${sectionHeader(document, '考核结果')}<section class="result-overview"><div><span>最终加权总分</span><strong>${finalScore}</strong></div><div><span>考核等级</span><strong>${grade}</strong></div></section><table class="result-table"><thead><tr><th>考核维度</th><th>考核得分</th><th>权重合计</th></tr></thead><tbody><tr><td>业务考核总得分</td><td>${score(document.businessScore)}</td><td>${percentageFromFraction(dimensionWeight(businessItems))}</td></tr><tr><td>能力与态度评估得分</td><td>${score(document.abilityScore)}</td><td>${percentageFromFraction(dimensionWeight(abilityItems))}</td></tr><tr class="total-row"><td>最终加权总分</td><td>${finalScore}</td><td>${percentageFromFraction(document.weightTotal)}</td></tr></tbody></table><section class="distribution"><h2>判定与发放标准</h2><table><thead><tr><th>最终加权总分</th><th>考核等级</th><th>发放标准</th></tr></thead><tbody><tr><td>100 分及以上</td><td>合格</td><td>按 100% 发放</td></tr><tr><td>90 分至不足 100 分</td><td>合格</td><td>按 85% 发放</td></tr><tr><td>不足 90 分</td><td>不合格</td><td>不发放</td></tr></tbody></table></section><p class="archive-note">被考核人自行打印或另存 PDF，按公司要求完成签字后留存归档。</p>${signatureBlock()}</article>`;
}

/** Produces print-ready, self-contained HTML. Source text is escaped before insertion. */
export function renderAssessmentDocument(input: AssessmentDocument, legacyZeroScores = false): string {
  const document = legacyZeroScores ? withAssessmentZeroScores(input) : input;
  const scriptHash = createHash('sha256').update(assessmentPaginationScript).digest('base64');
  const policy = `default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; font-src data:; connect-src 'none'; img-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeHtml(policy)}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(document.employee.name)}${escapeHtml(monthLabel(document.month))}绩效考核表</title><style>
${assessmentDisplayFontStyles(document.employee.name)}
@page { size: A4 landscape; margin: 10mm 12mm; }
* { box-sizing: border-box; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
html, body { margin: 0; padding: 0; background: #f5f0e9; color: #342d29; font-family: "Noto Sans SC", "PingFang SC", "Microsoft YaHei", Arial, sans-serif; font-size: 10pt; line-height: 1.5; }
.print-page { width: 297mm; height: 210mm; margin: 0 auto 24px; padding: 10mm 12mm; background: #fff; outline: 1px solid #d9cfc4; display: flex; flex-direction: column; break-before: page; page-break-before: always; }
.page-body { flex: 1; min-height: 0; }
.print-page > .page-header, .print-page > .metadata, .print-page > .section-title, .print-page > .page-footer { flex-shrink: 0; }
#print-document { font: inherit; padding: 8px 16px; cursor: pointer; }
.print-toolbar { margin: 12px auto; width: 297mm; }
#pagination-status { padding: 16px; }
#assessment-pages { padding: 16px; width: max-content; min-width: 100%; }
.notes[data-continuation] b::after { content: "（续）"; }
tr[data-continuation] .ordinal::after { content: attr(data-item-number) "续"; font-size: 8pt; color: #776b61; }
.print-page:first-of-type { break-before: auto; page-break-before: auto; }
.page-header { display: flex; justify-content: space-between; gap: 12mm; align-items: baseline; border-bottom: .6pt solid #d9cfc4; padding-bottom: 4mm; margin-bottom: 3mm; }
h1, .section-title, .employee-name, .distribution h2 { font-family: "Assessment Display", "Noto Serif SC", "Songti SC", serif; }
h1 { overflow-wrap: anywhere; margin: 0; font-size: 18pt; line-height: 1.3; font-weight: 600; }
.employee-name { margin: 0; min-width: 0; max-width: 45%; overflow-wrap: anywhere; text-align: right; font-size: 11pt; line-height: 1.4; font-weight: 600; }
.section-title { color: #8c4f38; margin: 0 0 3mm; font-size: 12pt; line-height: 1.4; font-weight: 600; }
.folio { min-height: 9.6pt; margin: 3mm 0 0; text-align: right; color: #776b61; font-size: 8pt; line-height: 1.2; }
table { width: 100%; border-collapse: collapse; }
.metadata { table-layout: fixed; margin-bottom: 5mm; font-size: 9pt; }
.metadata th, .metadata td { padding: 2pt; text-align: center; vertical-align: middle; overflow-wrap: anywhere; }
.metadata th { width: 7%; color: #776b61; font-weight: 400; }
.metadata td { width: 13%; }
.assessment-table { table-layout: fixed; border-top: .6pt solid #8c4f38; border-bottom: .6pt solid #8c4f38; font-size: 9.5pt; line-height: 1.5; }
.assessment-table thead { display: table-header-group; background: #f2eae1; color: #342d29; }
.assessment-table th { padding: 6pt 3pt; font-size: 9pt; line-height: 1.4; font-weight: 700; text-align: center; border-bottom: .6pt solid #c4ad99; }
.assessment-table td { padding: 6pt 3pt; text-align: center; vertical-align: middle; border-top: .4pt solid #e3d9ce; overflow-wrap: anywhere; }
.assessment-table tr { break-inside: avoid; page-break-inside: avoid; }
.assessment-table .ordinal, .assessment-table .number { text-align: center; white-space: normal; padding-left: 3px; padding-right: 3px; }
.assessment-table .item-name { font-weight: 400; white-space: pre-wrap; }
.assessment-table .item-name span { display: inline-block; max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; text-align: left; }
.assessment-table .column-groups th { text-align: center; padding: 4pt 3pt; font-size: 9.5pt; font-weight: 500; background: #e5d6c7; color: #342d29; border-bottom: .4pt solid #d9cfc4; }
.assessment-table .column-labels th { white-space: nowrap; padding: 6pt 2pt; font-weight: 500; background: #f2eae1; border-bottom: .6pt solid #c4ad99; }
.assessment-table tr[data-row-tone="base"] { background: #fff; }
.assessment-table tr[data-row-tone="alternate"] { background: #faf6f0; }
.business-table .column-groups th:last-child, .business-table .column-labels th:nth-child(7), .business-table td:nth-child(7), .ability-table .column-groups th:last-child, .ability-table .column-labels th:nth-child(6), .ability-table td:nth-child(6) { border-left: .6pt solid #c4ad99; }
.assessment-table .rule { color: #4b4038; }
.assessment-table .column-labels th:nth-child(n+4), .result-table th:nth-child(n+2) { text-align: center; }
.assessment-table .column-labels th:first-child { text-align: center; }
.assessment-table td.weighted { font-weight: 700; }
.number, .result-table td:nth-child(n+2), .score-summary strong, .result-overview strong { font-variant-numeric: tabular-nums; }
.assessment-table .output { white-space: pre-wrap; }
.score-summary { display: grid; grid-template-columns: 1.7fr .8fr .55fr .9fr .75fr; align-items: center; min-height: 35px; border-bottom: .6pt solid #c4ad99; background: #f2eae1; font-size: 9.5pt; }
.score-summary > * { padding: 7px 9px; text-align: center; }.score-summary span { font-weight: 700; }.score-summary b { text-align: center; color: #776b61; font-size: 9pt; }.score-summary strong { text-align: center; font-size: 11pt; }
.notes { margin-top: 16px; font-size: 9.5pt; }.notes h2, .distribution h2 { margin: 0 0 5px; font-size: 10pt; }.notes ol { margin: 0; padding-left: 0; list-style: none; }.notes li { margin: 6px 0; }.notes b { margin-right: 6px; }.note-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.rule-note, .archive-note { margin: 10px 0 0; color: #776b61; font-size: 8.5pt; }
.page-footer { margin-top: 4mm; }
.signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 18mm; margin-top: 0; font-size: 9pt; break-inside: avoid; page-break-inside: avoid; }.signature { display: grid; grid-template-columns: 28mm 1fr; align-items: end; border-bottom: .6pt solid #b49d89; min-height: 34px; }.signature span { color: #776b61; font-weight: 400; }.signature i { display: block; height: 30px; }
.result-overview { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin: 4px 0 20px; }.result-overview > div { text-align: center; padding: 8px 0 12px; border-bottom: .6pt solid #c4ad99; }.result-overview span { display: block; color: #776b61; font-size: 10pt; font-weight: 700; }.result-overview strong { display: block; margin-top: 4px; font-size: 18pt; line-height: 1.3; font-weight: 500; }
.result-table, .distribution table { border-top: .6pt solid #8c4f38; border-bottom: .6pt solid #8c4f38; }.result-table th, .distribution th { padding: 8px; background: #f2eae1; color: #342d29; text-align: center; font-size: 9pt; }.result-table td, .distribution td { text-align: center; vertical-align: middle; padding: 9px; border-top: .4pt solid #e3d9ce; }.result-table td:nth-child(n+2) { text-align: center; }.total-row { background: #ecdfd0; font-weight: 700; }.total-row td { border-top: .6pt solid #c4ad99; }.distribution { margin-top: 22px; }.distribution h2 { font-size: 12pt; font-weight: 600; color: #8c4f38; }.distribution th, .distribution td { text-align: center; }
.result-table tbody tr:nth-child(even):not(.total-row), .distribution tbody tr:nth-child(even) { background: #faf6f0; }
.distribution th:first-child, .distribution td:first-child, .distribution th:last-child, .distribution td:last-child { text-align: center; }
@media print { html, body { background: #fff; } #assessment-pages { padding: 0; min-width: 0; width: auto; } .print-page { width: 273mm; height: 190mm; padding: 0; margin: 0; outline: none; box-shadow: none; } .print-toolbar { display: none; } }
</style></head><body><div class="print-toolbar" hidden><button id="print-document" disabled>打印 / 另存为 PDF</button></div><p id="pagination-status" role="status">正在排版，请稍候。</p><noscript>需要启用 JavaScript 才能完成分页并打印文档。</noscript><main id="assessment-pages"></main><template id="assessment-source">${businessSection(document, legacyZeroScores)}${abilitySection(document, legacyZeroScores)}${resultSection(document, legacyZeroScores)}</template><script>${assessmentPaginationScript}</script></body></html>`;
}
