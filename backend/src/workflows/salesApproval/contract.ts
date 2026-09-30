import { createHash } from 'node:crypto';
import { z } from 'zod';

export class SalesApprovalError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
export const DEFAULT_SALES_APPROVAL_CODE = 'F9D7448E-E900-431D-A044-7393BDA14371';
const amount = z.string().trim().regex(/^\d{1,12}(?:\.\d{1,2})?$/);
function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && Number(value.slice(0, 4)) >= 1000;
}
const date = z.string().refine(validDate);
export const salesApprovalInputSchema = z.object({
  description: z.string().trim().min(1).max(10000),
  paymentMethod: z.string().trim().min(1).max(200),
  rows: z.array(z.object({
    platform: z.string().trim().min(1).max(200),
    startDate: date, endDate: date, salesAmount: amount, commissionAmount: amount
  }).strict().refine(row => row.startDate <= row.endDate)).min(1).max(100),
  fileIds: z.array(z.string().uuid()).min(1).max(20)
}).strict().superRefine((input, ctx) => {
  if (new Set(input.fileIds).size !== input.fileIds.length) ctx.addIssue({ code: 'custom', message: '附件重复。', path: ['fileIds'] });
});
export type SalesApprovalInput = z.infer<typeof salesApprovalInputSchema>;
export type ApprovalWidget = { id: string; name: string; type: string; required?: boolean; visible?: boolean; display_condition?: unknown; children?: ApprovalWidget[]; option?: unknown };
export type SalesApprovalDefinition = {
  name: string; fingerprint: string;
  fields: { description: ApprovalWidget; payment: ApprovalWidget; details: ApprovalWidget; platform: ApprovalWidget; period: ApprovalWidget; sales: ApprovalWidget; commission: ApprovalWidget; attachment: ApprovalWidget; image: ApprovalWidget };
  paymentOptions: Array<{ value: string; label: string }>;
};
function invalidDefinition(): never {
  throw new SalesApprovalError(409, 'APPROVAL_DEFINITION_CHANGED', '商务销售审批表单已变化或包含不支持的字段，请联系管理员核对飞书流程。');
}
function record(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
function widgetArray(value: unknown): ApprovalWidget[] {
  if (!Array.isArray(value) || value.some(item => !record(item) || typeof item.id !== 'string' || typeof item.type !== 'string' || typeof item.name !== 'string')) return invalidDefinition();
  return value as ApprovalWidget[];
}
/** Validate the complete definition before any remote file upload or instance creation. */
export function parseSalesApprovalDefinition(value: unknown): SalesApprovalDefinition {
  if (!record(value) || value.approval_name !== '商务销售审批') return invalidDefinition();
  let rawForm: unknown;
  try { rawForm = typeof value.form === 'string' ? JSON.parse(value.form) : value.form; } catch { return invalidDefinition(); }
  const widgets = widgetArray(rawForm);
  const find = (list: ApprovalWidget[], name: string, types: string[]) => {
    const matches = list.filter(widget => widget.name === name && types.includes(widget.type));
    if (matches.length !== 1) return invalidDefinition();
    return matches[0]!;
  };
  const details = find(widgets, '销售明细', ['fieldList']);
  const children = widgetArray(details.children);
  const periods = children.filter(widget => widget.type === 'dateInterval');
  if (periods.length !== 1) return invalidDefinition();
  const fields = {
    description: find(widgets, '销售描述', ['textarea']), payment: find(widgets, '提成支付方式', ['radio', 'radioV2']), details,
    platform: find(children, '平台(渠道)', ['input']), period: periods[0]!,
    sales: find(children, '平台销售金额', ['number']), commission: find(children, '平台销售提成金额', ['number']),
    attachment: find(widgets, '销售提成明细表（含各渠道及各销售人员）', ['attachmentV2']), image: find(widgets, '图片', ['image', 'imageV2'])
  };
  const all = [...widgets, ...children];
  const mapped = new Set(Object.values(fields).map(field => field.id));
  if (new Set(all.map(widget => widget.id)).size !== all.length || all.length !== mapped.size || all.some(widget => widget.display_condition != null || widget.visible === false)) return invalidDefinition();
  if (!Array.isArray(value.node_list) || value.node_list.some(node => !record(node) || node.need_approver === true || node.require_signature === true)) return invalidDefinition();
  if (!Array.isArray(fields.payment.option)) return invalidDefinition();
  const paymentOptions = fields.payment.option.map(option => {
    if (!record(option) || typeof option.value !== 'string' || !option.value || typeof option.text !== 'string' || !option.text) return invalidDefinition();
    return { value: option.value, label: option.text };
  });
  if (!paymentOptions.length || new Set(paymentOptions.map(option => option.value)).size !== paymentOptions.length) return invalidDefinition();
  const fingerprint = createHash('sha256').update(JSON.stringify({ form: rawForm, nodes: value.node_list })).digest('hex');
  return { name: value.approval_name, fingerprint, fields, paymentOptions };
}
export function parseSalesApprovalInput(value: unknown): SalesApprovalInput {
  const parsed = salesApprovalInputSchema.safeParse(value);
  if (!parsed.success) throw new SalesApprovalError(400, 'INVALID_SALES_APPROVAL', '请填写销售描述、支付方式、销售周期和有效金额，并添加明细附件。');
  return parsed.data;
}
export function buildSalesApprovalForm(definition: SalesApprovalDefinition, input: SalesApprovalInput, files: Array<{ kind: 'attachment' | 'image'; code: string }>) {
  if (!definition.paymentOptions.some(option => option.value === input.paymentMethod)) throw new SalesApprovalError(400, 'INVALID_PAYMENT_METHOD', '请选择当前审批流程中的提成支付方式。');
  const attachments = files.filter(file => file.kind === 'attachment').map(file => file.code);
  if (!attachments.length || files.some(file => !file.code)) throw new SalesApprovalError(400, 'ATTACHMENT_REQUIRED', '请添加销售提成明细附件。');
  const f = definition.fields;
  if (f.image.required && !files.some(file => file.kind === 'image')) throw new SalesApprovalError(400, 'IMAGE_REQUIRED', '当前飞书流程要求添加图片。');
  const field = (widget: ApprovalWidget, value: unknown) => ({ id: widget.id, type: widget.type, value });
  return [field(f.description, input.description), field(f.payment, input.paymentMethod), field(f.details, input.rows.map(row => [
    field(f.platform, row.platform), field(f.period, { start: `${row.startDate}T00:00:00+08:00`, end: `${row.endDate}T00:00:00+08:00`, interval: (Date.parse(row.endDate) - Date.parse(row.startDate)) / 86400000 }),
    field(f.sales, Number(row.salesAmount)), field(f.commission, Number(row.commissionAmount))
  ])), field(f.attachment, attachments), field(f.image, files.filter(file => file.kind === 'image').map(file => file.code))];
}
