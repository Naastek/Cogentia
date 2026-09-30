import type { SalesApprovalInput } from '../../api/services/salesApproval';
export type ApprovalRow = SalesApprovalInput['rows'][number];
export function cents(value: string): bigint | null {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0'));
}
export function money(value: bigint): string { return `${value / 100n}.${String(value % 100n).padStart(2, '0')}`; }
export function netAmount(row: ApprovalRow): string {
  if (!row.settlement) return row.salesAmount;
  const {grossAmount, addAmount, deductAmount} = row.settlement;
  const gross = cents(grossAmount), add = cents(addAmount), deduct = cents(deductAmount);
  if (gross === null || add === null || deduct === null || gross + add < deduct || gross + add - deduct > 99999999999999n) return '';
  return money(gross + add - deduct);
}
export function emptySettlementRow(month: string, personName = ''): ApprovalRow {
  const [year, number] = month.split('-').map(Number);
  return { platform: '全平台汇总', startDate: `${month}-01`, endDate: `${month}-${new Date(year!,number!,0).getDate()}`, salesAmount: '', commissionAmount: '', settlement: { personName, month, grossAmount: '', addAmount: '0.00', deductAmount: '0.00' } };
}
export function settlementSummary(rows: ApprovalRow[], remarks = ''): string {
  let total = 0n, commission = 0n;
  const lines = ['人员及月度信息'];
  for (const [index,row] of rows.entries()) {
    const s = row.settlement;
    if (!s) continue;
    const base = cents(row.salesAmount), payout = cents(row.commissionAmount);
    if (base !== null) total += base;
    if (payout !== null) commission += payout;
    lines.push(`${index+1}. 姓名：${s.personName || '待填写'}`, `月份：${s.month}`, `平台：${row.platform}`, `销售周期：${row.startDate} 至 ${row.endDate}`, `原销售额：${s.grossAmount || '待填写'}`, `增加：${s.addAmount || '待填写'}`, `扣减：${s.deductAmount || '待填写'}`, `计提成销售额：${row.salesAmount || '待核对'}`, `提成金额：${row.commissionAmount || '待填写'}`);
  }
  const complete = rows.every(row => cents(row.salesAmount) !== null && cents(row.commissionAmount) !== null);
  lines.push('汇总', `计提成销售额合计：${complete ? money(total) : '待填写完整'}`, `提成金额合计：${complete ? money(commission) : '待填写完整'}`);
  if (remarks.trim()) lines.push(`备注：${remarks.trim()}`);
  return lines.join('\n');
}
// Aggregate source precision before rounding; rounding each fee can change the total.
export function sumSourceAmounts(values: string[]): string {
  let total = 0n;
  for (const value of values) {
    if (!/^\d+(\.\d{1,6})?$/.test(value)) throw new Error('来源金额格式无效');
    const [whole, fraction = ''] = value.split('.');
    total += BigInt(whole!) * 1000000n + BigInt(fraction.padEnd(6,'0'));
  }
  return money((total + 5000n) / 10000n);
}
