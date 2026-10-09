import { describe, expect, it, vi } from 'vitest';
import { createFeishuClient, extractFeishuWikiToken, FeishuClientError, type FeishuField, type FeishuRecord } from '../src/workflows/assessment/feishuClient.js';
import {
  AssessmentSourceMappingError,
  normalizeAssessmentDocuments,
  pullAssessmentDocuments,
  type AssessmentSourceTable,
  type FeishuAssessmentSourceConfig
} from '../src/workflows/assessment/sourceMapping.js';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function fields(names: string[]): FeishuField[] {
  return names.map((field_name, index) => ({ field_id: `fld${index}`, field_name, type: 1 }));
}

function record(record_id: string, values: Record<string, unknown>): FeishuRecord {
  return { record_id, fields: values };
}

const detailFields = [
  '月份', '评价维度', '考核项目', '目标与评分规则', '满分', '权重', '考核目标', '考核结果',
  '数据类计算结果', '主管评分', '总评价分', '加权得分', '评分注释'
];

const config: FeishuAssessmentSourceConfig = {
  sourceUrl: 'https://example.feishu.cn/wiki/WikiToken123',
  peopleTableId: 'tblPeople',
  summaryTableId: 'tblSummary',
  periodTableId: 'tblPeriod',
  bindings: [{
    personRecordId: 'recPerson',
    detailTableId: 'tblDetail',
    summaryRecordIds: ['recSummary'],
    periodRecordIds: ['recPeriod']
  }]
};

function sourceTables(): AssessmentSourceTable[] {
  return [
    {
      tableId: 'tblPeople',
      fields: fields(['姓名', '员工编号', '部门', '岗位', '入职日期']),
      records: [record('recPerson', { 姓名: '黄诗敏', 员工编号: 'GH00029', 部门: '市场部', 岗位: '市场运营', 入职日期: Date.parse('2026-09-01T16:00:00Z') })]
    },
    {
      tableId: 'tblSummary',
      fields: fields(['员工编号', '姓名', '月份', '最终加权分数', '权重合计', '考核项目数', '已评分项目数']),
      records: [record('recSummary', { 员工编号: 'GH00029', 姓名: ['黄诗敏'], 月份: ['2026年10月'], 最终加权分数: '', 权重合计: '100%', 考核项目数: '2', 已评分项目数: '2' })]
    },
    {
      tableId: 'tblPeriod',
      fields: fields(['员工编号', '月份', '考核月份', '业务得分', '能力态度得分', '权重合计']),
      records: [record('recPeriod', { 员工编号: 'GH00029', 月份: [], 考核月份: '2026-10', 业务得分: null, 能力态度得分: null, 权重合计: 1 })]
    },
    {
      tableId: 'tblDetail',
      fields: fields(detailFields),
      records: [
        record('recData', {
          月份: ['2026年10月'], 评价维度: ['业务考核'], 考核项目: '短视频发布',
          目标与评分规则: '不少于100条每月', 满分: 120, 权重: 0.9, 考核目标: 100, 考核结果: 40,
          数据类计算结果: '0.4', 主管评分: null, 总评价分: '48', 加权得分: '10', 评分注释: null,
          员工编号: 'GH00029'
        }),
        record('recAbility', {
          月份: ['2026年10月'], 评价维度: ['能力态度'], 考核项目: '学习能力',
          目标与评分规则: '按岗位要求和当月事实评分', 满分: 120, 权重: 0.1, 考核目标: null, 考核结果: null,
          数据类计算结果: '', 主管评分: 120, 总评价分: '120', 加权得分: '12', 评分注释: '主管填写',
          员工编号: 'GH00029'
        })
      ]
    }
  ];
}

describe('Feishu assessment source client', () => {
  it('uses only the fixed Feishu API origin, caches the tenant token and follows page tokens', async () => {
    const calls: Array<{ url: string; authorization: string | null; body: string }> = [];
    const fetchImpl = vi.fn(async (request: string | URL | Request, init?: RequestInit) => {
      const url = String(request);
      const headers = new Headers(init?.headers);
      expect(init?.redirect).toBe('error');
      calls.push({ url, authorization: headers.get('authorization'), body: String(init?.body ?? '') });
      if (url.endsWith('/open-apis/auth/v3/tenant_access_token/internal')) {
        return json({ code: 0, tenant_access_token: 'tenant-token', expire: 7200 });
      }
      if (url.includes('/wiki/v2/spaces/get_node')) {
        return json({ code: 0, data: { node: { obj_token: 'BaseToken123', obj_type: 'bitable', node_token: 'WikiToken123' } } });
      }
      if (url.includes('/tables?') && !url.includes('page_token=')) {
        return json({ code: 0, data: { items: [{ table_id: 'tblA', name: 'A' }], has_more: true, page_token: 'next-page' } });
      }
      if (url.includes('page_token=next-page')) {
        return json({ code: 0, data: { items: [{ table_id: 'tblB', name: 'B' }], has_more: false } });
      }
      throw new Error(`unexpected request ${url}`);
    });
    const client = createFeishuClient({ appId: 'cli_test', appSecret: 'private-secret', fetchImpl: fetchImpl as typeof fetch });
    expect(await client.resolveWikiToken('WikiToken123')).toMatchObject({ objToken: 'BaseToken123', objType: 'bitable' });
    expect(await client.listTables('BaseToken123')).toEqual([
      expect.objectContaining({ table_id: 'tblA' }), expect.objectContaining({ table_id: 'tblB' })
    ]);
    expect(calls.every((call) => call.url.startsWith('https://open.feishu.cn/'))).toBe(true);
    expect(calls.filter((call) => call.url.includes('tenant_access_token')).length).toBe(1);
    expect(calls.filter((call) => !call.url.includes('tenant_access_token')).every((call) => call.authorization === 'Bearer tenant-token')).toBe(true);
    expect(JSON.stringify(calls.filter((call) => !call.url.includes('tenant_access_token')))).not.toContain('private-secret');
  });

  it('rejects non-Feishu source URLs and does not expose provider error bodies', async () => {
    expect(() => extractFeishuWikiToken('http://127.0.0.1/wiki/private')).toThrowError(FeishuClientError);
    const fetchImpl = vi.fn(async (request: string | URL | Request) => {
      if (String(request).includes('tenant_access_token')) return json({ code: 0, tenant_access_token: 'tenant-token', expire: 7200 });
      return json({ code: 999, msg: 'secret-provider-detail' }, 500);
    });
    const client = createFeishuClient({ appId: 'cli_test', appSecret: 'private-secret', fetchImpl: fetchImpl as typeof fetch });
    await expect(client.listTables('BaseToken123')).rejects.toMatchObject({ code: 'FEISHU_API_ERROR' });
    try {
      await client.listTables('BaseToken123');
    } catch (error) {
      expect(String(error)).not.toContain('secret-provider-detail');
      expect(JSON.stringify(error)).not.toContain('private-secret');
    }
  });

  it('rejects incomplete pagination envelopes instead of treating missing items as an empty table', async () => {
    const fetchImpl = vi.fn(async (request: string | URL | Request) => {
      if (String(request).includes('tenant_access_token')) return json({ code: 0, tenant_access_token: 'tenant-token', expire: 7200 });
      return json({ code: 0, data: { has_more: false } });
    });
    const client = createFeishuClient({ appId: 'cli_test', appSecret: 'private-secret', fetchImpl: fetchImpl as typeof fetch });
    await expect(client.listTables('BaseToken123')).rejects.toMatchObject({ code: 'FEISHU_RESPONSE_INVALID' });
  });

  it('shares one tenant-token request across concurrent reads', async () => {
    let tokenCalls = 0;
    const fetchImpl = vi.fn(async (request: string | URL | Request) => {
      if (String(request).includes('tenant_access_token')) {
        tokenCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return json({ code: 0, tenant_access_token: 'tenant-token', expire: 7200 });
      }
      return json({ code: 0, data: { items: [], has_more: false } });
    });
    const client = createFeishuClient({ appId: 'cli_test', appSecret: 'private-secret', fetchImpl: fetchImpl as typeof fetch });
    await Promise.all([client.listTables('BaseToken123'), client.listTables('BaseToken123')]);
    expect(tokenCalls).toBe(1);
  });

  it('cancels an oversized streamed response before buffering the complete body', async () => {
    let streamCancelled = false;
    const oversizedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8 * 1024 * 1024));
        controller.enqueue(new Uint8Array(8 * 1024 * 1024));
        controller.enqueue(new Uint8Array([1]));
      },
      cancel() {
        streamCancelled = true;
      }
    });
    const fetchImpl = vi.fn(async (request: string | URL | Request) => {
      if (String(request).includes('tenant_access_token')) return json({ code: 0, tenant_access_token: 'tenant-token', expire: 7200 });
      return new Response(oversizedStream, { status: 200 });
    });
    const client = createFeishuClient({ appId: 'cli_test', appSecret: 'private-secret', fetchImpl: fetchImpl as typeof fetch });
    await expect(client.listTables('BaseToken123')).rejects.toMatchObject({ code: 'FEISHU_RESPONSE_TOO_LARGE' });
    expect(streamCancelled).toBe(true);
  });
});

describe('Feishu assessment source mapping', () => {
  function tablesWithoutEmployeeNumbers() {
    const tables = sourceTables();
    for (const table of tables) {
      for (const record of table.records) delete record.fields['员工编号'];
    }
    return tables;
  }

  it.each([undefined, null, '', '   '])('preserves a missing employee number (%s) with explicit record bindings', (employeeNo) => {
    const tables = tablesWithoutEmployeeNumbers();
    tables[0]!.records[0]!.fields['员工编号'] = employeeNo;
    const [document] = normalizeAssessmentDocuments({ config, tables });
    expect(document).toMatchObject({ personRecordId: 'recPerson', summaryRecordId: 'recSummary', employee: { employeeNo: '' }, readyToArchive: true, issues: [] });
  });

  it('uses stable person links without an employee number and does not treat the blank as an identity', () => {
    const tables = tablesWithoutEmployeeNumbers();
    tables[1]!.records[0]!.fields['人员'] = [{ record_id: 'recPerson' }];
    tables[1]!.records[0]!.fields['最终加权分数'] = '100';
    tables[2]!.records[0]!.fields['人员'] = [{ record_id: 'recPerson' }];
    tables[2]!.records.push(record('recOtherPeriod', { 员工编号: '', 人员: [{ record_id: 'recOther' }], 考核月份: '2026-10' }));
    const linkedConfig = { ...config, bindings: [{ personRecordId: 'recPerson', detailTableId: 'tblDetail' }] };
    const [document] = normalizeAssessmentDocuments({ config: linkedConfig, tables });
    expect(document).toMatchObject({ employee: { employeeNo: '' }, readyToArchive: true, issues: [] });
    delete tables[2]!.records[0]!.fields['人员'];
    expect(() => normalizeAssessmentDocuments({ config: linkedConfig, tables }))
      .toThrowError(expect.objectContaining({ code: 'ASSESSMENT_SOURCE_PERSON_LINK_MISSING' }));
  });

  it('rejects an explicitly bound period linked to another person even when both numbers are blank', () => {
    const tables = tablesWithoutEmployeeNumbers();
    tables[2]!.records[0]!.fields['人员'] = [{ record_id: 'recOther' }];
    expect(() => normalizeAssessmentDocuments({ config, tables }))
      .toThrowError(expect.objectContaining({ code: 'ASSESSMENT_SOURCE_PERIOD_PERSON_MISMATCH' }));
  });

  it.each([
    ['tblSummary', 'ASSESSMENT_SOURCE_SUMMARY_PERSON_MISMATCH'],
    ['tblPeriod', 'ASSESSMENT_SOURCE_PERIOD_PERSON_MISMATCH'],
    ['tblDetail', 'ASSESSMENT_SOURCE_DETAIL_PERSON_MISMATCH']
  ])('still rejects conflicting employee numbers in %s when the person number is blank', (tableId, code) => {
    const tables = tablesWithoutEmployeeNumbers();
    tables.find(table => table.tableId === tableId)!.records[0]!.fields['员工编号'] = 'OTHER-001';
    expect(() => normalizeAssessmentDocuments({ config, tables }))
      .toThrowError(expect.objectContaining({ code }));
  });

  it('preserves source item scores and derives a blank monthly aggregate without summing rounded rows', () => {
    const [document] = normalizeAssessmentDocuments({ config, tables: sourceTables() });
    expect(document).toMatchObject({
      personRecordId: 'recPerson',
      month: '2026-10',
      employee: { name: '黄诗敏', employeeNo: 'GH00029', hireDate: '2026-09-02' },
      finalScore: 55.2,
      businessScore: null,
      abilityScore: null,
      weightTotal: 1,
      readyToArchive: true,
      issues: []
    });
    expect(document!.items[0]).toMatchObject({
      recordId: 'recData', dimension: '业务考核', dataScore: 48, evaluationScore: null,
      totalScore: 48, weightedScore: 10, target: 100, actual: 40
    });
    expect(document!.items[1]).toMatchObject({
      recordId: 'recAbility', dimension: '能力与态度', dataScore: null, evaluationScore: 120,
      totalScore: 120, weightedScore: 12, target: null, actual: null
    });
  });

  it.each([null, '', undefined, 0])('distinguishes missing scores from explicitly earned zero (%s)', (value) => {
    const tables = sourceTables();
    const summary = tables[1]!.records[0]!.fields;
    summary['最终加权分数'] = value;
    summary['已评分项目数'] = value === 0 ? 2 : 0;
    for (const record of tables[3]!.records) {
      record.fields['总评价分'] = value;
      record.fields['加权得分'] = value;
    }
    const [document] = normalizeAssessmentDocuments({ config, tables });
    expect(document).toMatchObject({ finalScore: value === 0 ? 0 : null, readyToArchive: value === 0 });
    expect(document!.items.every(item => item.totalScore === (value === 0 ? 0 : null) && item.weightedScore === (value === 0 ? 0 : null))).toBe(true);
    if (value !== 0) expect(document!.issues).toContain('“短视频发布”尚未评分');
  });

  it('accepts 单项满分 and preserves missing values when both names exist', () => {
    const tables = sourceTables();
    const detail = tables.find(table => table.tableId === 'tblDetail')!;
    detail.fields.push(...fields(['单项满分']));
    detail.records[0].fields['单项满分'] = 100;
    detail.records[1].fields['单项满分'] = null;
    const [document] = normalizeAssessmentDocuments({ config, tables });
    expect(document.items.map(item => item.maxScore)).toEqual([100, null]);
    detail.fields = detail.fields.filter(field => field.field_name !== '满分');
    expect(normalizeAssessmentDocuments({ config, tables })[0].items[0].maxScore).toBe(100);
    detail.records[0].fields['单项满分'] = -1;
    expect(() => normalizeAssessmentDocuments({ config, tables })).toThrow(AssessmentSourceMappingError);
  });

  it('reads renamed numeric fields and employee output without mixing supervisor notes', () => {
    const tables = sourceTables();
    const detail = tables[3]!;
    for (const field of detail.fields) {
      if (['考核目标', '考核结果'].includes(field.field_name)) field.field_name += '（数值）';
    }
    for (const record of detail.records) {
      record.fields['考核目标（数值）'] = record.fields['考核目标'];
      record.fields['考核结果（数值）'] = record.fields['考核结果'];
      delete record.fields['考核目标']; delete record.fields['考核结果'];
    }
    detail.records[0]!.fields['结果产出'] = '已交付方案 <script>alert(1)</script>';
    const [document] = normalizeAssessmentDocuments({ config, tables });
    expect(document!.items[0]).toMatchObject({ target: 100, actual: 40, output: '已交付方案 <script>alert(1)</script>', note: null });
  });

  it('preserves a blocker for an empty total with a nonzero source weighted score', () => {
    const tables = sourceTables();
    tables[3]!.records[0]!.fields['总评价分'] = null;
    tables[1]!.records[0]!.fields['已评分项目数'] = 1;
    const [document] = normalizeAssessmentDocuments({ config, tables });
    expect(document!.readyToArchive).toBe(false);
    expect(document!.issues).toContain('“短视频发布”尚未评分');
    expect(document!.items[0]!.weightedScore).toBe(10);
  });

  it('counts explicit source scores with wrapped numeric weights', () => {
    const tables = sourceTables();
    for (const record of tables[3]!.records) record.fields['权重'] = { value: record.fields['权重'] };
    const [document] = normalizeAssessmentDocuments({ config, tables });
    expect(document!.readyToArchive).toBe(true);
  });

  it('fails closed when a shared table has neither explicit record bindings nor person record links', () => {
    const unbound = { ...config, bindings: [{ personRecordId: 'recPerson', detailTableId: 'tblDetail' }] };
    expect(() => normalizeAssessmentDocuments({ config: unbound, tables: sourceTables() }))
      .toThrowError(expect.objectContaining<Partial<AssessmentSourceMappingError>>({ code: 'ASSESSMENT_SOURCE_PERSON_LINK_MISSING' }));
  });

  it('accepts an explicitly bound summary without redundant person fields', () => {
    const tables = sourceTables();
    const summary = tables.find((table) => table.tableId === 'tblSummary')!.records[0]!;
    delete summary.fields['员工编号'];
    summary.fields['最终加权分数'] = '100';
    const [document] = normalizeAssessmentDocuments({ config, tables });
    expect(document).toMatchObject({ summaryRecordId: 'recSummary', readyToArchive: true, issues: [] });
  });

  it('rejects a summary with both the configured person and a conflicting person link', () => {
    const tables = sourceTables();
    tables[1]!.records[0]!.fields['人员'] = [{ record_id: 'recPerson' }, { record_id: 'recOther' }];
    expect(() => normalizeAssessmentDocuments({ config, tables }))
      .toThrowError(expect.objectContaining({ code: 'ASSESSMENT_SOURCE_SUMMARY_PERSON_MISMATCH' }));
  });

  it('rejects a period with both the configured person and a conflicting person link', () => {
    const tables = sourceTables();
    tables[2]!.records[0]!.fields['人员'] = [{ record_id: 'recPerson' }, { record_id: 'recOther' }];
    expect(() => normalizeAssessmentDocuments({ config, tables }))
      .toThrowError(expect.objectContaining({ code: 'ASSESSMENT_SOURCE_PERIOD_PERSON_MISMATCH' }));
  });

  it('blocks archive when a positive-weight item has no weighted score', () => {
    const tables = sourceTables();
    tables.find((table) => table.tableId === 'tblSummary')!.records[0]!.fields['最终加权分数'] = '100';
    const detail = tables.find((table) => table.tableId === 'tblDetail')!.records[0]!;
    detail.fields['加权得分'] = '';
    const [document] = normalizeAssessmentDocuments({ config, tables });
    expect(document!.readyToArchive).toBe(false);
    expect(document!.issues).toContain('“短视频发布”缺少加权分');
  });

  it('rejects an empty detail table and a summary month without matching details', () => {
    const emptyTables = sourceTables();
    emptyTables.find((table) => table.tableId === 'tblDetail')!.records = [];
    expect(() => normalizeAssessmentDocuments({ config, tables: emptyTables }))
      .toThrowError(expect.objectContaining<Partial<AssessmentSourceMappingError>>({ code: 'ASSESSMENT_SOURCE_DETAIL_EMPTY' }));

    const missingMonthTables = sourceTables();
    missingMonthTables.find((table) => table.tableId === 'tblSummary')!.records.push(record('recSummary2', {
      员工编号: 'GH00029', 月份: ['2026年11月'], 最终加权分数: '', 权重合计: '100%'
    }));
    const missingMonthConfig = {
      ...config,
      bindings: [{ ...config.bindings[0]!, summaryRecordIds: ['recSummary', 'recSummary2'] }]
    };
    expect(() => normalizeAssessmentDocuments({ config: missingMonthConfig, tables: missingMonthTables }))
      .toThrowError(expect.objectContaining<Partial<AssessmentSourceMappingError>>({ code: 'ASSESSMENT_SOURCE_DETAIL_MONTH_MISSING' }));
  });

  it('rejects missing source fields instead of silently inventing defaults', () => {
    const tables = sourceTables();
    tables.find((table) => table.tableId === 'tblDetail')!.fields = fields(detailFields.filter((name) => name !== '总评价分'));
    expect(() => normalizeAssessmentDocuments({ config, tables }))
      .toThrowError(expect.objectContaining<Partial<AssessmentSourceMappingError>>({ code: 'ASSESSMENT_SOURCE_SCHEMA_MISSING' }));
  });

  it('pulls and validates every configured table through the read-only client contract', async () => {
    const tables = sourceTables();
    const byId = new Map(tables.map((table) => [table.tableId, table]));
    const client = {
      resolveWikiToken: vi.fn(async () => ({ objToken: 'BaseToken123', objType: 'bitable', nodeToken: 'WikiToken123' })),
      listTables: vi.fn(async () => tables.map((table) => ({ table_id: table.tableId, name: table.tableId }))),
      listFields: vi.fn(async (_base: string, tableId: string) => byId.get(tableId)!.fields),
      listRecords: vi.fn(async (_base: string, tableId: string) => byId.get(tableId)!.records)
    };
    const result = await pullAssessmentDocuments(client, config);
    expect(result.baseToken).toBe('BaseToken123');
    expect(result.documents).toHaveLength(1);
    expect(client.listFields).toHaveBeenCalledTimes(4);
    expect(client.listRecords).toHaveBeenCalledTimes(4);
  });

  it('uses a trusted /base token directly without resolving an arbitrary URL', async () => {
    const tables = sourceTables();
    const byId = new Map(tables.map((table) => [table.tableId, table]));
    const client = {
      resolveWikiToken: vi.fn(),
      listTables: vi.fn(async () => tables.map((table) => ({ table_id: table.tableId, name: table.tableId }))),
      listFields: vi.fn(async (_base: string, tableId: string) => byId.get(tableId)!.fields),
      listRecords: vi.fn(async (_base: string, tableId: string) => byId.get(tableId)!.records)
    };
    const result = await pullAssessmentDocuments(client, { ...config, sourceUrl: 'https://example.feishu.cn/base/BaseToken123' });
    expect(result.baseToken).toBe('BaseToken123');
    expect(client.resolveWikiToken).not.toHaveBeenCalled();
  });
});
