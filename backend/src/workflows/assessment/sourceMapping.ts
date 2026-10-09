import {
  FeishuClientError,
  parseFeishuSource,
  type FeishuClient,
  type FeishuField,
  type FeishuRecord
} from './feishuClient.js';
import { createHash } from 'node:crypto';

export type AssessmentDimension = '业务考核' | '能力与态度';
export type AssessmentScalar = number | string | null;

export interface FeishuAssessmentPersonBinding {
  personRecordId: string;
  detailTableId: string;
  summaryRecordIds?: string[];
  periodRecordIds?: string[];
}

export interface FeishuAssessmentSourceConfig {
  sourceUrl: string;
  peopleTableId: string;
  summaryTableId: string;
  periodTableId: string;
  bindings: FeishuAssessmentPersonBinding[];
  mappingMode?: 'people-table';
}

export interface AssessmentEmployee {
  name: string;
  employeeNo: string;
  department: string;
  position: string;
  hireDate: string | null;
}

export interface AssessmentItem {
  recordId: string;
  dimension: AssessmentDimension;
  name: string;
  rule: string;
  maxScore: number | null;
  weight: number;
  target: AssessmentScalar;
  actual: AssessmentScalar;
  dataScore: number | null;
  evaluationScore: number | null;
  totalScore: number | null;
  weightedScore: number | null;
  note: string | null;
  output?: string | null;
}

export interface AssessmentDocument {
  personRecordId: string;
  // Absent from snapshots written before source-record provenance was retained.
  summaryRecordId?: string;
  month: string;
  employee: AssessmentEmployee;
  items: AssessmentItem[];
  finalScore: number | null;
  businessScore: number | null;
  abilityScore: number | null;
  weightTotal: number | null;
  readyToArchive: boolean;
  issues: string[];
}

export interface ClosedAssessmentMonths {
  expectedIdentityKey: string | null;
  byPerson: ReadonlyMap<string, ReadonlySet<string>>;
  summaryRecordIds?: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

export interface AssessmentSourceTable {
  tableId: string;
  fields: FeishuField[];
  records: FeishuRecord[];
}

export class AssessmentSourceMappingError extends Error {
  constructor(readonly code: string, readonly publicMessage: string) {
    super(code);
  }
}

const ID_PATTERN = /^[A-Za-z0-9_-]{3,128}$/;
const PERSON_LINK_FIELDS = ['人员', '人员配置', '员工'];
const DETAIL_FIELDS = [
  '月份', '评价维度', '考核项目', '目标与评分规则', '权重',
  '数据类计算结果', '主管评分', '总评价分', '加权得分', '评分注释'
];
const PEOPLE_FIELDS = ['姓名', '员工编号', '部门', '岗位'];
const SUMMARY_FIELDS = ['月份', '最终加权分数', '权重合计'];
const PERIOD_FIELDS = ['业务得分', '能力态度得分'];
export const DETAIL_LINK_FIELD = '绩效明细表';

function mappingError(code: string, message: string): never {
  throw new AssessmentSourceMappingError(code, message);
}

function requireId(value: string, label: string) {
  const normalized = value.trim();
  if (!ID_PATTERN.test(normalized)) mappingError('ASSESSMENT_SOURCE_CONFIG_INVALID', `${label}格式无效。`);
  return normalized;
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function unwrap(value: unknown): unknown {
  if (Array.isArray(value)) return value.length === 1 ? unwrap(value[0]) : value;
  const item = object(value);
  if (!item) return value;
  for (const key of ['value', 'text', 'name']) {
    if (key in item) return unwrap(item[key]);
  }
  return value;
}

function text(value: unknown): string {
  const unwrapped = unwrap(value);
  if (typeof unwrapped === 'string') return unwrapped.trim();
  if (typeof unwrapped === 'number' && Number.isFinite(unwrapped)) return String(unwrapped);
  return '';
}

function outputText(value: unknown): string {
  if (Array.isArray(value)) return value.map(outputText).join('');
  return text(value);
}

function requiredText(value: unknown, label: string) {
  const normalized = text(value);
  if (!normalized) mappingError('ASSESSMENT_SOURCE_VALUE_INVALID', `${label}不能为空。`);
  return normalized;
}

function numberOrNull(value: unknown, label: string): number | null {
  const unwrapped = unwrap(value);
  if (unwrapped === null || unwrapped === undefined || unwrapped === '') return null;
  const parsed = typeof unwrapped === 'number' ? unwrapped : Number(unwrapped);
  if (!Number.isFinite(parsed)) mappingError('ASSESSMENT_SOURCE_VALUE_INVALID', `${label}必须是有效数字。`);
  return parsed;
}

function nonNegativeNumberOrNull(value: unknown, label: string): number | null {
  const parsed = numberOrNull(value, label);
  if (parsed !== null && parsed < 0) mappingError('ASSESSMENT_SOURCE_VALUE_INVALID', `${label}不能为负数。`);
  return parsed;
}

function weightOrNull(value: unknown, label: string): number | null {
  const unwrapped = unwrap(value);
  if (typeof unwrapped === 'string' && unwrapped.trim().endsWith('%')) {
    const parsed = Number(unwrapped.trim().slice(0, -1));
    if (!Number.isFinite(parsed)) mappingError('ASSESSMENT_SOURCE_VALUE_INVALID', `${label}必须是有效比例。`);
    return parsed / 100;
  }
  return numberOrNull(unwrapped, label);
}

function scalar(value: unknown): AssessmentScalar {
  const unwrapped = unwrap(value);
  if (unwrapped === null || unwrapped === undefined || unwrapped === '') return null;
  if (typeof unwrapped === 'number') {
    if (!Number.isFinite(unwrapped)) return null;
    return unwrapped;
  }
  if (typeof unwrapped === 'string') return unwrapped.trim() || null;
  return null;
}

function dateOrNull(value: unknown, label: string): string | null {
  const unwrapped = unwrap(value);
  if (unwrapped === null || unwrapped === undefined || unwrapped === '') return null;
  if (typeof unwrapped === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(unwrapped)) return unwrapped;
  const timestamp = typeof unwrapped === 'number'
    ? unwrapped
    : typeof unwrapped === 'string' && /^\d{10,13}$/.test(unwrapped) ? Number(unwrapped) : Date.parse(String(unwrapped));
  const milliseconds = timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp;
  if (!Number.isFinite(milliseconds)) mappingError('ASSESSMENT_SOURCE_VALUE_INVALID', `${label}不是有效日期。`);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date(milliseconds));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  if (!values.year || !values.month || !values.day) mappingError('ASSESSMENT_SOURCE_VALUE_INVALID', `${label}不是有效日期。`);
  return `${values.year}-${values.month}-${values.day}`;
}

function normalizeMonth(value: unknown, label: string): string {
  const raw = text(value);
  const match = raw.match(/^(\d{4})(?:年|-)(\d{1,2})(?:月)?$/);
  if (!match) mappingError('ASSESSMENT_SOURCE_MONTH_INVALID', `${label}不是有效月份。`);
  const month = Number(match[2]);
  if (month < 1 || month > 12) mappingError('ASSESSMENT_SOURCE_MONTH_INVALID', `${label}不是有效月份。`);
  return `${match[1]}-${String(month).padStart(2, '0')}`;
}

function dimension(value: unknown, label: string): AssessmentDimension {
  const raw = text(value).replace(/[、/]/g, '与');
  if (raw === '业务考核') return raw;
  if (['能力态度', '能力与态度', '态度与能力'].includes(raw)) return '能力与态度';
  return mappingError('ASSESSMENT_SOURCE_DIMENSION_INVALID', `${label}的评价维度必须是“业务考核”或“能力与态度”。`);
}

// Use values the user can actually search in Feishu, never API order or a hidden record ID.
function detailRecordLabel(record: FeishuRecord, employeeName: string) {
  const month = text(record.fields['月份']) || text(record.fields['考核月份']);
  const visibleNumber = text(record.fields['记录']);
  const item = text(record.fields['考核项目']);
  return [employeeName, month || '月份未填写', visibleNumber ? `记录 ${visibleNumber}` : '', item ? `“${item}”` : '考核项目未填写'].filter(Boolean).join(' · ');
}

function linkedRecordIds(value: unknown): string[] {
  const found = new Set<string>();
  const visit = (candidate: unknown) => {
    if (typeof candidate === 'string' && /^rec[A-Za-z0-9_-]+$/.test(candidate)) {
      found.add(candidate);
      return;
    }
    if (Array.isArray(candidate)) {
      for (const item of candidate) visit(item);
      return;
    }
    const item = object(candidate);
    if (!item) return;
    for (const key of ['record_id', 'id']) {
      const id = item[key];
      if (typeof id === 'string' && id.startsWith('rec')) found.add(id);
    }
    visit(item.record_ids);
    visit(item.value);
  };
  visit(value);
  return [...found];
}

function recordLinksPerson(record: FeishuRecord, personRecordId: string) {
  return PERSON_LINK_FIELDS.some((field) => linkedRecordIds(record.fields[field]).includes(personRecordId));
}

function tableMap(tables: AssessmentSourceTable[]) {
  const mapped = new Map<string, AssessmentSourceTable>();
  for (const table of tables) {
    if (mapped.has(table.tableId)) mappingError('ASSESSMENT_SOURCE_TABLE_DUPLICATE', `数据表 ${table.tableId} 被重复提供。`);
    mapped.set(table.tableId, table);
  }
  return mapped;
}

function requiredTable(tables: Map<string, AssessmentSourceTable>, tableId: string, label: string) {
  const table = tables.get(tableId);
  if (!table) mappingError('ASSESSMENT_SOURCE_TABLE_MISSING', `缺少${label}。`);
  return table;
}

function assertFields(table: AssessmentSourceTable, expected: string[], label: string, alternatives: string[] = []) {
  const names = new Set(table.fields.map((field) => field.field_name));
  const missing = expected.filter((field) => !names.has(field));
  if (missing.length > 0 || (alternatives.length > 0 && !alternatives.some((field) => names.has(field)))) {
    const details = [...missing, alternatives.length > 0 && !alternatives.some((field) => names.has(field)) ? alternatives.join('/') : ''].filter(Boolean);
    mappingError('ASSESSMENT_SOURCE_SCHEMA_MISSING', `${label}缺少字段：${details.join('、')}。`);
  }
}

function recordsForBinding(
  records: FeishuRecord[],
  personRecordId: string,
  configuredRecordIds: string[] | undefined,
  label: string,
  claimedIds: Set<string>,
  fallbackEmployeeNo?: string,
  allowMissing = false
) {
  const configured = new Set((configuredRecordIds ?? []).map((id) => requireId(id, `${label}记录 ID`)));
  let selected: FeishuRecord[];
  if (configured.size > 0) {
    selected = records.filter((record) => configured.has(record.record_id));
    const missing = [...configured].filter((id) => !selected.some((record) => record.record_id === id));
    if (missing.length > 0 && !allowMissing) mappingError('ASSESSMENT_SOURCE_RECORD_MISSING', `${label}记录不存在：${missing.join('、')}。`);
  } else {
    selected = records.filter((record) => recordLinksPerson(record, personRecordId));
    if (selected.length === 0 && fallbackEmployeeNo) {
      selected = records.filter((record) => text(record.fields['员工编号']) === fallbackEmployeeNo);
    }
  }
  const unresolvableIdentity = !configured.size && records.some(record =>
    !PERSON_LINK_FIELDS.some(field => linkedRecordIds(record.fields[field]).length)
    && (!fallbackEmployeeNo || !text(record.fields['员工编号'])));
  if (selected.length === 0 && (!allowMissing || unresolvableIdentity)) {
    mappingError('ASSESSMENT_SOURCE_PERSON_LINK_MISSING', `${label}没有人员关联记录；请配置来源记录 ID 或在飞书表中增加人员关联字段。`);
  }
  for (const record of selected) {
    if (claimedIds.has(record.record_id)) mappingError('ASSESSMENT_SOURCE_RECORD_AMBIGUOUS', `${label}记录 ${record.record_id} 被绑定给多个人员。`);
    claimedIds.add(record.record_id);
  }
  return selected;
}

function recordMonth(record: FeishuRecord, label: string) {
  const source = text(record.fields['月份']) ? record.fields['月份'] : record.fields['考核月份'];
  return normalizeMonth(source, `${label}的月份`);
}

function uniqueByMonth(records: FeishuRecord[], label: string) {
  const result = new Map<string, FeishuRecord>();
  for (const record of records) {
    const month = recordMonth(record, label);
    if (result.has(month)) mappingError('ASSESSMENT_SOURCE_MONTH_DUPLICATE', `${label}在 ${month} 存在多条记录。`);
    result.set(month, record);
  }
  return result;
}

function mapItem(record: FeishuRecord, targetField: string, actualField: string, maxScoreField: string, label: string): AssessmentItem {
  const weight = numberOrNull(record.fields['权重'], `${label}的权重`);
  if (weight === null) mappingError('ASSESSMENT_SOURCE_VALUE_INVALID', `${label}：权重未填写，请在飞书补充。`);
  if (weight < 0 || weight > 1) mappingError('ASSESSMENT_SOURCE_VALUE_INVALID', `${label}：权重须在 0%～100% 之间，请在飞书检查。`);
  const totalScore = nonNegativeNumberOrNull(record.fields['总评价分'], `${label}的总评价分`);
  const dataCalculationPresent = scalar(record.fields['数据类计算结果']) !== null;
  return {
    recordId: record.record_id,
    dimension: dimension(record.fields['评价维度'], label),
    name: requiredText(record.fields['考核项目'], `${label}的名称`),
    rule: requiredText(record.fields['目标与评分规则'], `${label}的目标与评分规则`),
    maxScore: nonNegativeNumberOrNull(record.fields[maxScoreField], `${label}的满分`),
    weight,
    target: scalar(record.fields[targetField]),
    actual: scalar(record.fields[actualField]),
    dataScore: dataCalculationPresent ? totalScore : null,
    evaluationScore: dataCalculationPresent ? null : nonNegativeNumberOrNull(record.fields['主管评分'], `${label}的评价分`),
    totalScore,
    weightedScore: nonNegativeNumberOrNull(record.fields['加权得分'], `${label}的加权分`) ?? (totalScore === 0 ? 0 : null),
    note: text(record.fields['评分注释']) || null,
    output: outputText(record.fields['结果产出']) || null
  };
}

export function validateAssessmentSourceConfig(config: FeishuAssessmentSourceConfig) {
  parseFeishuSource(config.sourceUrl);
  requireId(config.peopleTableId, '人员配置表 ID');
  if (config.summaryTableId) requireId(config.summaryTableId, '月度汇总表 ID');
  if (config.periodTableId) requireId(config.periodTableId, '绩效周期表 ID');
  if (config.bindings.length === 0) mappingError('ASSESSMENT_SOURCE_CONFIG_INVALID', '至少需要配置一名员工的数据表绑定。');
  const people = new Set<string>();
  const detailTables = new Set<string>();
  for (const binding of config.bindings) {
    const personRecordId = requireId(binding.personRecordId, '人员记录 ID');
    const detailTableId = requireId(binding.detailTableId, '员工明细表 ID');
    if (people.has(personRecordId)) mappingError('ASSESSMENT_SOURCE_CONFIG_INVALID', `人员记录 ${personRecordId} 被重复绑定。`);
    if (detailTables.has(detailTableId)) mappingError('ASSESSMENT_SOURCE_CONFIG_INVALID', `明细表 ${detailTableId} 被重复绑定。`);
    people.add(personRecordId);
    detailTables.add(detailTableId);
    for (const id of [...(binding.summaryRecordIds ?? []), ...(binding.periodRecordIds ?? [])]) requireId(id, '来源记录 ID');
  }
  return config;
}

export function normalizeAssessmentDocuments(input: {
  config: FeishuAssessmentSourceConfig;
  tables: AssessmentSourceTable[];
  excludedMonths?: ReadonlyMap<string, ReadonlySet<string>>;
  expectedClosedSummaries?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  identityOnly?: boolean;
  onMonthIssue?: (issue: { month: string; message: string }) => void;
}): AssessmentDocument[] {
  const config = validateAssessmentSourceConfig(input.config);
  const tables = tableMap(input.tables);
  const peopleTable = requiredTable(tables, config.peopleTableId, '人员配置表');
  const summaryTable = config.summaryTableId ? requiredTable(tables, config.summaryTableId, '月度汇总表') : { tableId: '', fields: [], records: [] };
  const periodTable = config.periodTableId ? requiredTable(tables, config.periodTableId, '绩效周期表') : { tableId: '', fields: [], records: [] };
  assertFields(peopleTable, PEOPLE_FIELDS, '人员配置表');
  if (!input.identityOnly) {
    if (config.summaryTableId) assertFields(summaryTable, SUMMARY_FIELDS, '月度汇总表');
    if (config.periodTableId) assertFields(periodTable, config.mappingMode === 'people-table' ? PERIOD_FIELDS : [...PERIOD_FIELDS, '员工编号'], '绩效周期表', ['月份', '考核月份']);
  }

  const claimedSummaryIds = new Set<string>();
  const claimedPeriodIds = new Set<string>();
  const documents: AssessmentDocument[] = [];

  for (const binding of config.bindings) {
    const excludedMonths = input.excludedMonths?.get(binding.personRecordId);
    const expectedClosedSummaries = input.expectedClosedSummaries?.get(binding.personRecordId);
    const detailTable = requiredTable(tables, binding.detailTableId, `人员 ${binding.personRecordId} 的明细表`);
    if (!input.identityOnly) {
      assertFields(detailTable, DETAIL_FIELDS, `人员 ${binding.personRecordId} 的明细表`);
      assertFields(detailTable, [], '单项满分', ['单项满分', '满分']);
      assertFields(detailTable, [], '数值目标', ['考核目标（数值）', '考核目标']);
      assertFields(detailTable, [], '数值结果', ['考核结果（数值）', '考核结果']);
    }
    const person = peopleTable.records.find((record) => record.record_id === binding.personRecordId);
    if (!person) mappingError('ASSESSMENT_SOURCE_PERSON_MISSING', `人员记录 ${binding.personRecordId} 不存在。`);
    const employee: AssessmentEmployee = {
      name: requiredText(person.fields['姓名'], `人员 ${binding.personRecordId} 的姓名`),
      employeeNo: text(person.fields['员工编号']),
      department: requiredText(person.fields['部门'], `人员 ${binding.personRecordId} 的部门`),
      position: requiredText(person.fields['岗位'], `人员 ${binding.personRecordId} 的岗位`),
      hireDate: dateOrNull(person.fields['入职日期'], `人员 ${binding.personRecordId} 的入职日期`)
    };
    for (const [month, summaryId] of expectedClosedSummaries ?? []) {
      const existing = summaryTable.records.find(record => record.record_id === summaryId);
      if (!existing) continue;
      if (recordMonth(existing, '月度汇总表') !== month) mappingError('ASSESSMENT_SOURCE_SUMMARY_PERSON_MISMATCH', `月度汇总记录 ${summaryId} 的月份与已确认文档不一致。`);
      const links = PERSON_LINK_FIELDS.flatMap(field => linkedRecordIds(existing.fields[field]));
      if (links.some(id => id !== binding.personRecordId)
        || (text(existing.fields['员工编号']) && text(existing.fields['员工编号']) !== employee.employeeNo)
        || (!links.length && !text(existing.fields['员工编号']) && text(existing.fields['姓名']) && text(existing.fields['姓名']) !== employee.name)) {
        mappingError('ASSESSMENT_SOURCE_SUMMARY_PERSON_MISMATCH', `月度汇总记录 ${summaryId} 的人员身份已变化。`);
      }
    }
    const summaries = recordsForBinding(
      summaryTable.records, binding.personRecordId, binding.summaryRecordIds, '月度汇总表', claimedSummaryIds, undefined, true
    );
    const explicitSummaryIds = new Set((binding.summaryRecordIds ?? []).map((id) => requireId(id, '月度汇总表记录 ID')));
    const periods = recordsForBinding(
      periodTable.records, binding.personRecordId, binding.periodRecordIds, '绩效周期表', claimedPeriodIds, config.mappingMode === 'people-table' ? undefined : employee.employeeNo, true
    );
    for (const period of periods) {
      const periodPersonLinks = PERSON_LINK_FIELDS.flatMap((field) => linkedRecordIds(period.fields[field]));
      if (periodPersonLinks.some((id) => id !== binding.personRecordId)) {
        mappingError('ASSESSMENT_SOURCE_PERIOD_PERSON_MISMATCH', `绩效周期记录 ${period.record_id} 的人员关联与绑定人员不一致。`);
      }
      if (text(period.fields['员工编号']) && text(period.fields['员工编号']) !== employee.employeeNo) {
        mappingError('ASSESSMENT_SOURCE_PERIOD_PERSON_MISMATCH', `绩效周期记录 ${period.record_id} 的员工编号与绑定人员不一致。`);
      }
    }
    const summaryByMonth = uniqueByMonth(summaries, '月度汇总表');
    const periodByMonth = uniqueByMonth(periods, '绩效周期表');
    const detailByMonth = new Map<string, FeishuRecord[]>();
    const detailHasPersonField = detailTable.fields.some(field => PERSON_LINK_FIELDS.includes(field.field_name));
    for (const record of detailTable.records) {
      const label = detailRecordLabel(record, employee.name);
      const rowEmployeeNo = text(record.fields['员工编号']);
      if (rowEmployeeNo && rowEmployeeNo !== employee.employeeNo) {
        mappingError('ASSESSMENT_SOURCE_DETAIL_PERSON_MISMATCH', `${label}的员工编号与绑定人员不一致。`);
      }
      const rowName = text(record.fields['姓名']);
      if (rowName && rowName !== employee.name) {
        mappingError('ASSESSMENT_SOURCE_DETAIL_PERSON_MISMATCH', `${label}的姓名与绑定人员不一致。`);
      }
      const detailPersonLinks = PERSON_LINK_FIELDS.flatMap(field => linkedRecordIds(record.fields[field]));
      if (config.mappingMode === 'people-table' && detailHasPersonField && detailPersonLinks.length === 0) {
        mappingError('ASSESSMENT_SOURCE_DETAIL_PERSON_MISMATCH', `${label}缺少人员关联。`);
      }
      if (detailPersonLinks.some(id => id !== binding.personRecordId)) {
        mappingError('ASSESSMENT_SOURCE_DETAIL_PERSON_MISMATCH', `${label}的人员关联与绑定人员不一致。`);
      }
      const month = recordMonth(record, label);
      detailByMonth.set(month, [...(detailByMonth.get(month) ?? []), record]);
    }
    if (detailByMonth.size === 0 && !excludedMonths?.size && !input.identityOnly) {
      mappingError('ASSESSMENT_SOURCE_DETAIL_EMPTY', `${employee.name} 的考核明细表为空。`);
    }
    const missingDetailMonths = [...summaryByMonth.keys()].filter((month) => !detailByMonth.has(month) && !excludedMonths?.has(month));
    if (missingDetailMonths.length > 0 && !input.identityOnly) {
      if (input.onMonthIssue) {
        for (const month of missingDetailMonths) input.onMonthIssue({ month, message: `${employee.name} ${month} 有月度汇总但没有考核明细。` });
      } else mappingError('ASSESSMENT_SOURCE_DETAIL_MONTH_MISSING', `${employee.name} ${missingDetailMonths.join('、')} 有月度汇总但没有考核明细。`);
    }

    for (const [month, detailRecords] of detailByMonth) {
      const summary = summaryByMonth.get(month);
      let missingOwnership = false;
      if (summary) {
        const summaryPersonLinks = PERSON_LINK_FIELDS.flatMap((field) => linkedRecordIds(summary.fields[field]));
        const summaryEmployeeNo = text(summary.fields['员工编号']);
        const summaryName = text(summary.fields['姓名']);
        if (summaryPersonLinks.some((id) => id !== binding.personRecordId)) {
          mappingError('ASSESSMENT_SOURCE_SUMMARY_PERSON_MISMATCH', `月度汇总记录 ${summary.record_id} 的人员关联与绑定人员不一致。`);
        }
        if (summaryEmployeeNo && summaryEmployeeNo !== employee.employeeNo) {
          mappingError('ASSESSMENT_SOURCE_SUMMARY_PERSON_MISMATCH', `月度汇总记录 ${summary.record_id} 的员工编号与绑定人员不一致。`);
        }
        if (!summaryPersonLinks.length && !summaryEmployeeNo) {
          if (summaryName && summaryName !== employee.name) {
            mappingError('ASSESSMENT_SOURCE_SUMMARY_PERSON_MISMATCH', `月度汇总记录 ${summary.record_id} 的姓名与绑定人员不一致。`);
          }
          missingOwnership = !explicitSummaryIds.has(summary.record_id);
        }
      }
      // Closed scoring changes cannot replace a signed snapshot. Identity and
      // month checks above still run on source rows that remain present.
      if (input.identityOnly || excludedMonths?.has(month)) continue;
      try {
        const period = periodByMonth.get(month);
        const fieldNames = new Set(detailTable.fields.map(field => field.field_name));
        const items = detailRecords.map(record => mapItem(record, fieldNames.has('考核目标（数值）') ? '考核目标（数值）' : '考核目标', fieldNames.has('考核结果（数值）') ? '考核结果（数值）' : '考核结果', fieldNames.has('单项满分') ? '单项满分' : '满分', detailRecordLabel(record, employee.name)));
        const detailScore = items.every(item => item.weight === 0 || item.totalScore !== null)
          ? Math.round(items.reduce((total, item) => total + (item.totalScore ?? 0) * item.weight, 0) * 10) / 10 : null;
        const finalScore = detailScore === null ? null : nonNegativeNumberOrNull(summary?.fields['最终加权分数'], `${employee.name} ${month} 的最终加权分数`) ?? detailScore;
        const weightTotal = weightOrNull(summary?.fields['权重合计'], `${employee.name} ${month} 的权重合计`)
          ?? items.reduce((total, item) => total + item.weight, 0);
        const issues: string[] = missingOwnership ? ['月度汇总缺少人员关联或员工编号，不能正式归档'] : [];
        if (finalScore === null) issues.push('最终加权分数尚未生成');
        for (const item of items) {
          if (item.weight > 0 && item.totalScore === null) issues.push(`“${item.name}”尚未评分`);
          if (item.totalScore === 0 && item.weightedScore !== null && item.weightedScore !== 0) issues.push(`“${item.name}”总分与加权分不一致`);
          if (item.weight > 0 && item.weightedScore === null) issues.push(`“${item.name}”缺少加权分`);
        }
        if (weightTotal === null) issues.push('权重合计缺失');
        else if (Math.abs(weightTotal - 1) > 1e-9) issues.push('权重合计不是 100%');
        const itemWeightTotal = items.reduce((total, item) => total + item.weight, 0);
        if (Math.abs(itemWeightTotal - 1) > 1e-9) issues.push('考核项目权重合计不是 100%');
        else if (weightTotal !== null && Math.abs(itemWeightTotal - weightTotal) > 1e-9) issues.push('考核项目权重与月度汇总不一致');
        const positiveItems = items.filter((item) => item.weight > 0);
        const sourceItemCount = numberOrNull(summary?.fields['考核项目数'], `${employee.name} ${month} 的考核项目数`);
        const sourceScoredCount = numberOrNull(summary?.fields['已评分项目数'], `${employee.name} ${month} 的已评分项目数`);
        // Count explicitly entered scores; an empty score is not an earned zero.
        const actualScoredCount = detailRecords.filter((record, index) => items[index]!.weight > 0 && scalar(record.fields['总评价分']) !== null).length;
        if (sourceItemCount !== null && sourceItemCount !== positiveItems.length) issues.push('月度汇总的考核项目数与明细不一致');
        if (sourceScoredCount !== null && sourceScoredCount !== actualScoredCount) issues.push('月度汇总的已评分项目数与明细不一致');
        documents.push({
          personRecordId: binding.personRecordId,
          ...(summary ? { summaryRecordId: summary.record_id } : {}),
          month,
          employee,
          items,
          finalScore,
          businessScore: numberOrNull(period?.fields['业务得分'], `${employee.name} ${month} 的业务得分`),
          abilityScore: numberOrNull(period?.fields['能力态度得分'], `${employee.name} ${month} 的能力态度得分`),
          weightTotal,
          readyToArchive: issues.length === 0,
          issues
        });
      } catch (error) {
        if (!input.onMonthIssue || !(error instanceof AssessmentSourceMappingError)) throw error;
        input.onMonthIssue({ month, message: error.publicMessage });
      }
    }
  }
  return documents.sort((left, right) => left.personRecordId.localeCompare(right.personRecordId) || left.month.localeCompare(right.month));
}

export async function pullAssessmentDocuments(client: FeishuClient, config: FeishuAssessmentSourceConfig, excludedMonths?: ReadonlyMap<string, ReadonlySet<string>>, expectedClosedSummaries?: ReadonlyMap<string, ReadonlyMap<string, string>>) {
  validateAssessmentSourceConfig(config);
  const source = parseFeishuSource(config.sourceUrl);
  const baseToken = source.kind === 'base'
    ? source.token
    : await client.resolveWikiToken(source.token).then((node) => {
      if (node.objType !== 'bitable') {
        throw new FeishuClientError('FEISHU_SOURCE_NOT_BITABLE', 422, '飞书来源必须指向多维表格。');
      }
      return node.objToken;
    });
  const availableTables = await client.listTables(baseToken);
  const configuredTableIds = new Set([
    config.peopleTableId,
    config.summaryTableId,
    config.periodTableId,
    ...config.bindings.map((binding) => binding.detailTableId)
  ].filter(Boolean));
  const availableIds = new Set(availableTables.map((table) => table.table_id));
  const missing = [...configuredTableIds].filter((tableId) => !availableIds.has(tableId));
  if (missing.length > 0) mappingError('ASSESSMENT_SOURCE_TABLE_MISSING', `飞书来源中找不到已配置的数据表：${missing.join('、')}。`);
  const tables = await Promise.all([...configuredTableIds].map(async (tableId): Promise<AssessmentSourceTable> => {
    const [fields, records] = await Promise.all([
      client.listFields(baseToken, tableId),
      client.listRecords(baseToken, tableId)
    ]);
    return { tableId, fields, records };
  }));
  return { baseToken, documents: normalizeAssessmentDocuments({ config, tables, excludedMonths, expectedClosedSummaries }) };
}

export interface AssessmentSourcePerson {
  id: string;
  personRecordId: string;
  name: string;
  employeeNo: string;
  department: string;
  position: string;
  detailTableId: string | null;
  detailTableName: string | null;
  detailUrl: string | null;
  status: 'ready' | 'needs-attention';
  message: string | null;
  documentCount: number;
  identityVerified?: boolean;
  monthIssues?: { month: string; message: string }[];
}

export interface PulledAssessmentSource {
  baseToken: string;
  mappingMode: 'people-table' | 'legacy';
  documents: AssessmentDocument[];
  sources: AssessmentSourcePerson[];
}

function detailLink(value: unknown, sourceUrl: string, baseToken: string): { tableId: string; url: string } | null {
  const links: string[] = [];
  const visit = (raw: unknown) => {
    if (typeof raw === 'string') {
      const normalized = raw.trim();
      const markdownLink = normalized.match(/^\[[^\]]+\]\((https:\/\/[^\s)]+)\)$/);
      if (normalized) links.push(markdownLink?.[1] ?? normalized);
    } else if (Array.isArray(raw)) {
      raw.forEach(visit);
    } else {
      const item = object(raw);
      if (item) visit(item.link ?? item.url ?? item.value);
    }
  };
  visit(value);
  if (!links.length) return null;
  if (links.length !== 1) mappingError('ASSESSMENT_DETAIL_LINK_INVALID', '绩效明细表须填写唯一的数据表链接。');
  let url: URL;
  try { url = new URL(links[0]!); } catch { return mappingError('ASSESSMENT_DETAIL_LINK_INVALID', '绩效明细表链接格式无效。'); }
  const source = parseFeishuSource(sourceUrl);
  const path = url.pathname.split('/').filter(Boolean);
  const sameSource = path.length === 2 && ((path[0] === source.kind && path[1] === source.token) || (path[0] === 'base' && path[1] === baseToken));
  const tableId = url.searchParams.get('table');
  if (url.protocol !== 'https:' || !/^[a-zA-Z0-9-]+\.feishu\.cn$/.test(url.hostname)
    || url.username || url.password || url.port || !sameSource || !tableId || !ID_PATTERN.test(tableId)
    || url.searchParams.getAll('table').length !== 1) {
    mappingError('ASSESSMENT_DETAIL_LINK_INVALID', '绩效明细表链接必须指向当前飞书多维表格内的一张数据表。');
  }
  return { tableId, url: url.toString() };
}

export async function pullAssessmentSource(client: FeishuClient, config: FeishuAssessmentSourceConfig, closedMonths?: ClosedAssessmentMonths, targetPersonRecordId?: string): Promise<PulledAssessmentSource> {
  const source = parseFeishuSource(config.sourceUrl);
  const baseToken = source.kind === 'base' ? source.token : await client.resolveWikiToken(source.token).then(node => {
    if (node.objType !== 'bitable') throw new FeishuClientError('FEISHU_SOURCE_NOT_BITABLE', 422, '飞书来源必须指向多维表格。');
    return node.objToken;
  });
  const identityKey = createHash('sha256').update(JSON.stringify({ baseToken, peopleTableId: config.peopleTableId })).digest('hex');
  const excludedMonths = closedMonths?.expectedIdentityKey === identityKey ? closedMonths.byPerson : undefined;
  const expectedClosedSummaries = excludedMonths ? closedMonths?.summaryRecordIds : undefined;
  const availableTables = await client.listTables(baseToken);
  const tableNames = new Map(availableTables.map(table => [table.table_id, table.name]));
  for (const tableId of [config.peopleTableId, config.summaryTableId, config.periodTableId].filter(Boolean)) {
    if (!tableNames.has(tableId)) mappingError('ASSESSMENT_SOURCE_TABLE_MISSING', `飞书来源中找不到已配置的数据表：${tableId}。`);
  }
  const [peopleFields, peopleRecords] = await Promise.all([
    client.listFields(baseToken, config.peopleTableId), client.listRecords(baseToken, config.peopleTableId)
  ]);
  const mappingMode = peopleFields.some(field => field.field_name === DETAIL_LINK_FIELD) ? 'people-table' : 'legacy';
  if (mappingMode === 'legacy') {
    const selectedConfig = targetPersonRecordId ? { ...config, bindings: config.bindings.filter(binding => binding.personRecordId === targetPersonRecordId) } : config;
    if (targetPersonRecordId && selectedConfig.bindings.length !== 1) mappingError('ASSESSMENT_SOURCE_PERSON_MISSING', '飞书来源中找不到该员工的明细表绑定。');
    const pulled = await pullAssessmentDocuments(client, selectedConfig, excludedMonths, expectedClosedSummaries);
    const sources = selectedConfig.bindings.map(binding => {
      const person = peopleRecords.find(record => record.record_id === binding.personRecordId);
      const documents = pulled.documents.filter(doc => doc.personRecordId === binding.personRecordId);
      const url = new URL(config.sourceUrl); url.searchParams.set('table', binding.detailTableId);
      return {
        id: createHash('sha256').update(`${baseToken}:${binding.personRecordId}`).digest('hex'),
        personRecordId: binding.personRecordId,
        name: person ? text(person.fields['姓名']) : '', employeeNo: person ? text(person.fields['员工编号']) : '',
        department: person ? text(person.fields['部门']) : '', position: person ? text(person.fields['岗位']) : '',
        detailTableId: binding.detailTableId, detailTableName: tableNames.get(binding.detailTableId) ?? null,
        detailUrl: url.toString(), status: 'ready' as const, message: null, documentCount: documents.length
      };
    });
    return { baseToken, mappingMode, documents: pulled.documents, sources };
  }
  assertFields({ tableId: config.peopleTableId, fields: peopleFields, records: peopleRecords }, PEOPLE_FIELDS, '人员配置表');
  const optionalTables = await Promise.all([config.summaryTableId, config.periodTableId].filter(Boolean).map(async tableId => {
    const [fields, records] = await Promise.all([client.listFields(baseToken, tableId), client.listRecords(baseToken, tableId)]);
    return { tableId, fields, records };
  }));
  const coreTables: AssessmentSourceTable[] = [
    { tableId: config.peopleTableId, fields: peopleFields, records: peopleRecords }, ...optionalTables
  ];
  const discovered: { person: FeishuRecord; link: { tableId: string; url: string } | null; error: string | null }[] = [];
  for (const person of peopleRecords) {
    try {
      const link = detailLink(person.fields[DETAIL_LINK_FIELD], config.sourceUrl, baseToken);
      discovered.push({ person, link, error: link ? null : '人员配置缺少绩效明细表链接。' });
    } catch (error) {
      discovered.push({ person, link: null, error: error instanceof AssessmentSourceMappingError ? error.publicMessage : '绩效明细表链接无效。' });
    }
  }
  const claims = new Map<string, string[]>();
  for (const row of discovered) if (row.link) claims.set(row.link.tableId, [...(claims.get(row.link.tableId) ?? []), row.person.record_id]);
  const documents: AssessmentDocument[] = [];
  const sources: AssessmentSourcePerson[] = [];
  for (const row of discovered) {
    const { person, link } = row;
    if (targetPersonRecordId && person.record_id !== targetPersonRecordId) continue;
    let message = row.error;
    let identityVerified = false;
    const monthIssues: { month: string; message: string }[] = [];
    let personDocuments: AssessmentDocument[] = [];
    if (!message && link && (claims.get(link.tableId)?.length ?? 0) > 1) message = '绩效明细表被多位人员重复绑定。';
    if (!message && link && !tableNames.has(link.tableId)) message = '当前多维表格中找不到对应的绩效明细表。';
    if (!message && link && [config.peopleTableId, config.summaryTableId, config.periodTableId].includes(link.tableId)) message = '绩效明细表不能指向人员配置、周期或汇总表。';
    if (!message && link) {
      try {
        const [fields, records] = await Promise.all([client.listFields(baseToken, link.tableId), client.listRecords(baseToken, link.tableId)]);
        const personInput = {
          config: { ...config, mappingMode: 'people-table' as const, bindings: [{ personRecordId: person.record_id, detailTableId: link.tableId }] },
          tables: [...coreTables, { tableId: link.tableId, fields, records }], excludedMonths, expectedClosedSummaries
        };
        normalizeAssessmentDocuments({ ...personInput, identityOnly: true });
        identityVerified = true;
        personDocuments = normalizeAssessmentDocuments({
          ...personInput, onMonthIssue: issue => monthIssues.push(issue)
        });
        if (monthIssues.length) message = monthIssues.map(issue => issue.message).join('；');
        if (!message && !personDocuments.length && !excludedMonths?.get(person.record_id)?.size) message = '该人员暂无可同步的考核文档。';
      } catch (error) {
        message = error instanceof AssessmentSourceMappingError ? error.publicMessage : error instanceof FeishuClientError ? error.publicMessage : '读取该人员的明细表失败。';
      }
    }
    documents.push(...personDocuments);
    sources.push({
      id: createHash('sha256').update(`${baseToken}:${person.record_id}`).digest('hex'),
      personRecordId: person.record_id, name: text(person.fields['姓名']), employeeNo: text(person.fields['员工编号']),
      department: text(person.fields['部门']), position: text(person.fields['岗位']), detailTableId: link?.tableId ?? null,
      detailTableName: link ? tableNames.get(link.tableId) ?? null : null, detailUrl: link?.url ?? null,
      status: message ? 'needs-attention' : 'ready', message, documentCount: personDocuments.length,
      identityVerified, ...(monthIssues.length ? { monthIssues } : {})
    });
  }
  return { baseToken, mappingMode, documents, sources };
}
