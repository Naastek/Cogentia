import { describe, expect, it } from 'vitest';
import { buildSalesApprovalForm, parseSalesApprovalDefinition, parseSalesApprovalInput } from './contract.js';

import { definitionFixture } from '../../../tests/helpers/salesApprovalFixture.js';

const input = {
  description: '八月销售提成', paymentMethod: 'salary',
  rows: [{ platform: '本地验收·平台', startDate: '2026-08-01', endDate: '2026-08-31', salesAmount: '1000.15', commissionAmount: '20.00' }],
  fileIds: ['018f046f-a790-4d9c-8068-93e20e472a3e']
};
describe('sales approval contract', () => {
  it('maps a live definition and sends options, nested rows, dates, attachments and images in their native types', () => {
    const definition = parseSalesApprovalDefinition(definitionFixture());
    const form = buildSalesApprovalForm(definition, parseSalesApprovalInput(input), [{ kind: 'attachment', code: 'FILE' }, { kind: 'image', code: 'IMAGE' }]);
    expect(form[1]).toEqual({ id: 'payment', type: 'radioV2', value: 'salary' });
    expect(form[2]?.value).toEqual([[
      { id: 'platform', type: 'input', value: '本地验收·平台' },
      { id: 'period', type: 'dateInterval', value: { start: '2026-08-01T00:00:00+08:00', end: '2026-08-31T00:00:00+08:00', interval: 30 } },
      { id: 'sales', type: 'number', value: 1000.15 }, { id: 'commission', type: 'number', value: 20 }
    ]]);
    expect(form[3]).toEqual({ id: 'attachment', type: 'attachmentV2', value: ['FILE'] });
    expect(form[4]).toEqual({ id: 'image', type: 'image', value: ['IMAGE'] });
  });
  it.each(['-1', 'Infinity', '1e9', '1.001', '', '1000000000000'])('rejects invalid financial amount %s', salesAmount => {
    expect(() => parseSalesApprovalInput({ ...input, rows: [{ ...input.rows[0], salesAmount }] })).toThrow();
  });
  it.each(['2026-02-30', '2026-07-31', '2026-08-00'])('rejects invalid or reversed period %s', endDate => {
    expect(() => parseSalesApprovalInput({ ...input, rows: [{ ...input.rows[0], endDate }] })).toThrow();
  });
  it('rejects client identity overrides, duplicate attachment references and label-as-option submissions', () => {
    expect(() => parseSalesApprovalInput({ ...input, userId: 'someone-else' })).toThrow();
    expect(() => parseSalesApprovalInput({ ...input, fileIds: [input.fileIds[0], input.fileIds[0]] })).toThrow();
    expect(() => buildSalesApprovalForm(parseSalesApprovalDefinition(definitionFixture()), { ...input, paymentMethod: '工资发放' }, [{ kind: 'attachment', code: 'FILE' }])).toThrow();
  });
  it('does not accept an image instead of the required sales detail attachment', () => {
    expect(() => buildSalesApprovalForm(parseSalesApprovalDefinition(definitionFixture()), input, [{ kind: 'image', code: 'IMAGE' }])).toThrow();
  });
  it('normalizes a multi-person settlement into one description and maps every attachment into one form', () => {
    const batch = parseSalesApprovalInput({
      description: '客户端文案不会进入飞书表单', paymentMethod: 'salary', remarks: '已核对', fileIds: input.fileIds,
      rows: [
        { platform: '抖音', startDate: '2026-08-01', endDate: '2026-08-31', salesAmount: '1020.10', commissionAmount: '20', settlement: { personName: '张三', month: '2026-08', grossAmount: '1000.1', addAmount: '30', deductAmount: '10' } },
        { platform: '小红书', startDate: '2026-08-01', endDate: '2026-08-31', salesAmount: '500.00', commissionAmount: '10.50', settlement: { personName: '李四', month: '2026-09', grossAmount: '500', addAmount: '0', deductAmount: '0.00' } }
      ]
    });
    expect(batch.rows[0]?.settlement).toMatchObject({ grossAmount: '1000.10', addAmount: '30.00', deductAmount: '10.00' });
    expect(batch.description).toContain('姓名：张三\n月份：2026-08\n平台：抖音');
    expect(batch.description).toContain('姓名：李四\n月份：2026-09\n平台：小红书');
    expect(batch.description).toContain('计提成销售额合计：1520.10\n提成金额合计：30.50\n备注：已核对');
    expect(batch.description).not.toContain('客户端文案');
    const form = buildSalesApprovalForm(parseSalesApprovalDefinition(definitionFixture()), batch, [{ kind: 'attachment', code: 'SHEET' }, { kind: 'image', code: 'IMAGE-1' }, { kind: 'image', code: 'IMAGE-2' }]);
    expect(form[2]?.value).toEqual(expect.arrayContaining([expect.arrayContaining([expect.objectContaining({ id: 'platform', value: '张三 · 抖音' }), expect.objectContaining({ id: 'sales', value: 1020.1 })]) ]));
    expect(form[3]).toEqual({ id: 'attachment', type: 'attachmentV2', value: ['SHEET'] });
    expect(form[4]).toEqual({ id: 'image', type: 'image', value: ['IMAGE-1', 'IMAGE-2'] });
  });
  it.each([
    { rows: [{ ...input.rows[0], settlement: { personName: '张三', month: '2026-08', grossAmount: '100', addAmount: '0', deductAmount: '101' } }] },
    { rows: [{ ...input.rows[0], salesAmount: '99.99', settlement: { personName: '张三', month: '2026-08', grossAmount: '100', addAmount: '0', deductAmount: '0' } }] },
    { rows: [{ ...input.rows[0], settlement: { personName: '张三', month: '2026-08', grossAmount: '1000.15', addAmount: '0', deductAmount: '0' } }, input.rows[0]] }
  ])('rejects negative, inconsistent, or mixed settlement rows', value => {
    expect(() => parseSalesApprovalInput({ ...input, ...value })).toThrow();
  });
  it('keeps the original single-person input compatible', () => {
    expect(parseSalesApprovalInput(input)).toMatchObject({ description: '八月销售提成', rows: [{ platform: '本地验收·平台' }] });
  });
  it('fails closed on extra widgets, conditions, missing fields and required approvers', () => {
    const source = definitionFixture();
    const form = JSON.parse(source.form);
    expect(() => parseSalesApprovalDefinition({ ...source, form: JSON.stringify([...form, { id: 'account', type: 'account', name: '账户' }]) })).toThrow();
    expect(() => parseSalesApprovalDefinition({ ...source, form: JSON.stringify(form.slice(1)) })).toThrow();
    expect(() => parseSalesApprovalDefinition({ ...source, form: JSON.stringify(form.map((f: object) => ({ ...f, display_condition: {} }))) })).toThrow();
    expect(() => parseSalesApprovalDefinition({ ...source, node_list: [{ need_approver: true }] })).toThrow();
  });
  it('binds the preview fingerprint to definition changes', () => {
    const source = definitionFixture(); const changed = JSON.parse(source.form);
    changed[1].option.push({ value: 'new', text: '新增方式' });
    expect(parseSalesApprovalDefinition({ ...source, form: JSON.stringify(changed) }).fingerprint).not.toBe(parseSalesApprovalDefinition(source).fingerprint);
  });
});
