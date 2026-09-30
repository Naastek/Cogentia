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
