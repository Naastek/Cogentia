import { describe, expect, it } from 'vitest';
import { pullAssessmentSource, type FeishuAssessmentSourceConfig } from './sourceMapping.js';
import type { FeishuClient, FeishuField, FeishuRecord } from './feishuClient.js';
import { createHash } from 'node:crypto';

const sourceUrl = 'https://example.feishu.cn/base/baseToken123';
const config: FeishuAssessmentSourceConfig = {
  sourceUrl, peopleTableId: 'tblPeople', summaryTableId: 'tblSummary', periodTableId: 'tblPeriod',
  bindings: [{ personRecordId: 'recSecond', detailTableId: 'tblSecond' }]
};
const fields = (names: string[]): FeishuField[] => names.map((field_name, index) => ({ field_id: `fld${index}`, field_name, type: 1 }));
const record = (record_id: string, values: Record<string, unknown>): FeishuRecord => ({ record_id, fields: values });
const personLink = (id: string) => `https://example.feishu.cn/base/baseToken123?table=${id}`;

function client(secondDetailName = '错写的人名', secondLink: unknown = personLink('tblSecond')): FeishuClient {
  const tables = new Map<string, { fields: FeishuField[]; records: FeishuRecord[] }>([
    ['tblPeople', {
      fields: fields(['姓名', '员工编号', '部门', '岗位', '绩效明细表']),
      records: [
        record('recFirst', { 姓名: '甲', 员工编号: 'GH001', 部门: '销售', 岗位: '专员', 绩效明细表: [{ link: personLink('tblFirst'), text: '甲的表' }] }),
        record('recSecond', { 姓名: '乙', 员工编号: 'GH002', 部门: '销售', 岗位: '专员', 绩效明细表: secondLink })
      ]
    }],
    ['tblSummary', { fields: fields(['月份', '最终加权分数', '权重合计', '人员']), records: [
      record('recSummaryFirst', { 月份: '2026-09', 最终加权分数: 100, 权重合计: 1, 人员: [{ record_id: 'recFirst' }] }),
      record('recSummarySecond', { 月份: '2026-09', 最终加权分数: 100, 权重合计: 1, 人员: [{ record_id: 'recSecond' }] })
    ] }],
    ['tblPeriod', { fields: fields(['月份', '业务得分', '能力态度得分', '人员']), records: [
      record('recPeriodFirst', { 月份: '2026-09', 业务得分: 100, 能力态度得分: 100, 人员: [{ record_id: 'recFirst' }] }),
      record('recPeriodSecond', { 月份: '2026-09', 业务得分: 100, 能力态度得分: 100, 人员: [{ record_id: 'recSecond' }] })
    ] }],
    ...(['tblFirst', 'tblSecond'] as const).map((tableId): [string, { fields: FeishuField[]; records: FeishuRecord[] }] => [tableId, {
      fields: fields(['月份', '评价维度', '考核项目', '目标与评分规则', '权重', '数据类计算结果', '主管评分', '总评价分', '加权得分', '评分注释', '满分', '考核目标', '考核结果', '姓名']),
      records: [record(`recDetail${tableId}`, { 月份: '2026-09', 评价维度: '业务考核', 考核项目: '销售', 目标与评分规则: '完成目标', 权重: 1, 总评价分: 100, 加权得分: 100, 姓名: tableId === 'tblFirst' ? '甲' : secondDetailName })]
    }])
  ]);
  return {
    resolveWikiToken: async () => ({ objToken: 'baseToken123', objType: 'bitable', nodeToken: null }),
    listTables: async () => [...tables.keys()].map(table_id => ({ table_id, name: table_id })),
    listFields: async (_app, table) => tables.get(table)!.fields,
    listRecords: async (_app, table) => tables.get(table)!.records
  };
}

describe('assessment people table source mapping', () => {
  it('derives a month from detail when summary and period rows are absent, preserving other months', async () => {
    const source = client('乙');
    const original = source.listRecords;
    source.listRecords = async (base, table) => {
      const rows = await original(base, table);
      if (table !== 'tblSecond') return rows;
      return [...rows, record('recOctober', { ...rows[0]!.fields, 月份: '2026-10', 总评价分: 87.36, 加权得分: 87.4 })];
    };
    const pulled = await pullAssessmentSource(source, config);
    expect(pulled.documents.filter(doc => doc.personRecordId === 'recSecond')).toMatchObject([
      { month: '2026-09', finalScore: 100, businessScore: 100, abilityScore: 100 },
      { month: '2026-10', finalScore: 87.4, weightTotal: 1, businessScore: null, abilityScore: null }
    ]);
  });

  it('allows unconfigured optional tables and rounds the raw weighted sum only once', async () => {
    const source = client('乙');
    const original = source.listRecords;
    source.listRecords = async (base, table) => {
      const rows = await original(base, table);
      if (table !== 'tblSecond') return rows;
      return [0, 1].map(index => record(`recPrecision${index}`, { ...rows[0]!.fields, 权重: 0.5, 总评价分: 66.66, 加权得分: 33.3 }));
    };
    const pulled = await pullAssessmentSource(source, { ...config, summaryTableId: '', periodTableId: '' });
    expect(pulled.documents.find(doc => doc.personRecordId === 'recSecond')).toMatchObject({ finalScore: 66.7, weightTotal: 1, businessScore: null, abilityScore: null });
  });

  it('preserves blank scores and prevents an unfinished month from being archived', async () => {
    const source = client('乙');
    const original = source.listRecords;
    source.listRecords = async (base, table) => (await original(base, table)).map(row => table === 'tblSecond'
      ? { ...row, fields: { ...row.fields, 总评价分: null, 加权得分: null } } : row);
    const pulled = await pullAssessmentSource(source, { ...config, summaryTableId: '', periodTableId: '' });
    const doc = pulled.documents.find(doc => doc.personRecordId === 'recSecond');
    expect(doc).toMatchObject({ finalScore: null, readyToArchive: false });
    expect(doc?.items[0]).toMatchObject({ totalScore: null, weightedScore: null });
    expect(doc?.issues).toContain('“销售”尚未评分');
  });

  it('isolates invalid scoring to its person and month while retaining valid months', async () => {
    const source = client('乙');
    const original = source.listRecords;
    source.listRecords = async (base, table) => {
      const rows = await original(base, table);
      return table === 'tblSecond' ? [...rows, record('recInvalidOctober', { ...rows[0]!.fields, 月份: '2026-10', 权重: 'invalid' })] : rows;
    };
    const pulled = await pullAssessmentSource(source, config);
    expect(pulled.documents.map(doc => [doc.personRecordId, doc.month])).toEqual([['recFirst', '2026-09'], ['recSecond', '2026-09']]);
    expect(pulled.sources[1]).toMatchObject({ identityVerified: true, status: 'needs-attention', monthIssues: [{ month: '2026-10' }] });
  });

  it('ignores malformed scoring in a closed month only for the same source and person, while still validating identity', async () => {
    const source = client('乙');
    const original = source.listRecords;
    source.listRecords = async (base, table) => (await original(base, table)).map(row => table === 'tblSecond'
      ? { ...row, fields: { ...row.fields, 权重: '错误权重' } } : row);
    const closed = {
      expectedIdentityKey: createHash('sha256').update(JSON.stringify({ baseToken: 'baseToken123', peopleTableId: 'tblPeople' })).digest('hex'),
      byPerson: new Map([['recSecond', new Set(['2026-09'])]])
    };
    const frozen = await pullAssessmentSource(source, config, closed);
    expect(frozen.sources[1]?.status).toBe('ready');
    expect(frozen.documents.map(doc => doc.personRecordId)).toEqual(['recFirst']);
    const switched = await pullAssessmentSource(source, config, { ...closed, expectedIdentityKey: 'other-source' });
    expect(switched.sources[1]?.message).toContain('权重必须是有效数字');
    const wrongIdentity = await pullAssessmentSource(client(), config, closed);
    expect(wrongIdentity.sources[1]?.message).toContain('姓名与绑定人员不一致');
  });

  it('separates cross-month scoring errors from identity changes before preserving a closed month', async () => {
    const makeSource = () => client('乙');
    const closed = {
      expectedIdentityKey: createHash('sha256').update(JSON.stringify({ baseToken: 'baseToken123', peopleTableId: 'tblPeople' })).digest('hex'),
      byPerson: new Map([['recSecond', new Set(['2026-09'])]]),
      summaryRecordIds: new Map([['recSecond', new Map([['2026-09', 'recSummarySecond']])]])
    };
    const scoringError = makeSource();
    const original = scoringError.listRecords;
    scoringError.listRecords = async (base, table) => {
      const rows = await original(base, table);
      if (table === 'tblSecond') return [...rows, record('recOctober', { 月份: '2026-10', 姓名: '乙', 考核项目: '十月任务', 权重: '错误权重' })];
      if (table === 'tblSummary') return [...rows, record('recSummaryOctober', { 月份: '2026-10', 人员: [{ record_id: 'recSecond' }], 最终加权分数: 100, 权重合计: 1 })];
      if (table === 'tblPeriod') return [...rows, record('recPeriodOctober', { 月份: '2026-10', 人员: [{ record_id: 'recSecond' }], 业务得分: 100 })];
      return rows;
    };
    const partial = await pullAssessmentSource(scoringError, config, closed);
    expect(partial.sources[1]).toMatchObject({ status: 'needs-attention', identityVerified: true });
    expect(partial.sources[1]?.message).toContain('权重必须是有效数字');

    const stolen = makeSource();
    const sourceRecords = stolen.listRecords;
    stolen.listRecords = async (base, table) => (await sourceRecords(base, table)).map(row => table === 'tblSummary' && row.record_id === 'recSummarySecond'
      ? { ...row, fields: { ...row.fields, 人员: [{ record_id: 'recFirst' }] } } : row);
    expect((await pullAssessmentSource(stolen, config, closed)).sources[1]).toMatchObject({ status: 'needs-attention', identityVerified: false });

    const removed = makeSource();
    const prior = removed.listRecords;
    removed.listRecords = async (base, table) => table === 'tblSummary'
      ? (await prior(base, table)).filter(row => row.record_id !== 'recSummarySecond') : prior(base, table);
    expect((await pullAssessmentSource(removed, config, closed)).sources[1]).toMatchObject({ status: 'ready', identityVerified: true });
  });
  it.each([
    { weight: null, name: '', expected: '考核项目未填写：权重未填写，请在飞书补充。' },
    { weight: -0.1, name: '销售目标', expected: '“销售目标”：权重须在 0%～100% 之间' },
    { weight: 1.2, name: '销售目标', expected: '“销售目标”：权重须在 0%～100% 之间' },
    { weight: '不是数字', name: '销售目标', expected: '“销售目标”的权重必须是有效数字' }
  ])('locates invalid weight $weight using visible source values', async ({ weight, name, expected }) => {
    const source = client('乙');
    const original = source.listRecords;
    source.listRecords = async (base, table) => (await original(base, table)).map(row => table === 'tblSecond'
      ? { ...row, fields: { ...row.fields, 记录: [{ text: '20260922-001' }], 考核项目: name, 权重: weight } } : row);
    const pulled = await pullAssessmentSource(source, config);
    expect(pulled.documents.map(doc => doc.personRecordId)).toEqual(['recFirst']);
    expect(pulled.sources[1]?.message).toContain('乙 · 2026-09 · 记录 20260922-001');
    expect(pulled.sources[1]?.message).toContain(expected);
    expect(pulled.sources[1]?.message).not.toContain('recDetail');
    expect(pulled.sources[1]?.detailUrl).toBe(personLink('tblSecond'));
  });

  it('keeps zero weight valid and provides month/name context without a visible number', async () => {
    const source = client('乙');
    const original = source.listRecords;
    source.listRecords = async (base, table) => (await original(base, table)).map(row => table === 'tblSecond'
      ? { ...row, fields: { ...row.fields, 权重: 0 } } : row);
    const zero = await pullAssessmentSource(source, config);
    expect(zero.sources[1]?.status).toBe('ready');
    source.listRecords = async (base, table) => (await original(base, table)).map(row => table === 'tblSecond'
      ? { ...row, fields: { ...row.fields, 权重: null } } : row);
    const missing = await pullAssessmentSource(source, config);
    expect(missing.sources[1]?.message).toBe('乙 · 2026-09 · “销售”：权重未填写，请在飞书补充。');
  });

  it('uses the visible number for missing month and invalid dimension too', async () => {
    for (const delta of [{ 月份: '' }, { 评价维度: '未知维度' }]) {
      const source = client('乙');
      const original = source.listRecords;
      source.listRecords = async (base, table) => (await original(base, table)).map(row => table === 'tblSecond'
        ? { ...row, fields: { ...row.fields, 记录: '20260922-002', ...delta } } : row);
      const pulled = await pullAssessmentSource(source, config);
      expect(pulled.sources[1]?.status).toBe('needs-attention');
      expect(pulled.sources[1]?.message).toContain('记录 20260922-002');
      expect(pulled.sources[1]?.message).not.toContain('recDetail');
    }
  });

  it('uses the person link, retains a valid colleague, and flags copied identity in the other detail table', async () => {
    const pulled = await pullAssessmentSource(client(), config);
    expect(pulled.mappingMode).toBe('people-table');
    expect(pulled.documents.map(doc => doc.personRecordId)).toEqual(['recFirst']);
    expect(pulled.sources.map(source => source.status)).toEqual(['ready', 'needs-attention']);
    expect(pulled.sources[1]?.message).toContain('姓名与绑定人员不一致');
  });

  it('never falls back to legacy bindings when the link field exists but is blank', async () => {
    const pulled = await pullAssessmentSource(client('乙', ''), config);
    expect(pulled.documents.map(doc => doc.personRecordId)).toEqual(['recFirst']);
    expect(pulled.sources[1]?.message).toContain('缺少绩效明细表链接');
  });

  it('accepts the Markdown hyperlink representation returned by the Feishu CLI', async () => {
    const pulled = await pullAssessmentSource(client('乙', `[乙](${personLink('tblSecond')})`), config);
    expect(pulled.documents).toHaveLength(2);
    expect(pulled.sources.map(source => source.status)).toEqual(['ready', 'ready']);
  });

  it('rejects cross-base and duplicate detail table bindings per person', async () => {
    const crossBase = await pullAssessmentSource(client('乙', 'https://example.feishu.cn/base/anotherBase?table=tblSecond'), config);
    expect(crossBase.sources[1]?.status).toBe('needs-attention');
    expect(crossBase.sources[1]?.message).toContain('当前飞书多维表格');
    const duplicate = await pullAssessmentSource(client('乙', personLink('tblFirst')), config);
    expect(duplicate.documents).toHaveLength(0);
    expect(duplicate.sources.map(source => source.status)).toEqual(['needs-attention', 'needs-attention']);
  });
});
