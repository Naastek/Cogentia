export function definitionFixture() {
  const field = (id: string, name: string, type: string) => ({ id, name, type, visible: true, display_condition: null, required: true });
  return { approval_name: '商务销售审批', form: JSON.stringify([
    field('description', '销售描述', 'textarea'),
    { ...field('payment', '提成支付方式', 'radioV2'), option: [{ value: 'salary', text: '工资发放' }, { value: 'other', text: '其他' }] },
    { ...field('details', '销售明细', 'fieldList'), children: [field('platform', '平台(渠道)', 'input'), field('period', 'DateInterval', 'dateInterval'), field('sales', '平台销售金额', 'number'), field('commission', '平台销售提成金额', 'number')] },
    field('attachment', '销售提成明细表（含各渠道及各销售人员）', 'attachmentV2'), { ...field('image', '图片', 'image'), required: false }
  ]), node_list: [{ need_approver: false, require_signature: false }] };
}
