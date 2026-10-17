import type { CalendarPlan, CalendarRule } from '../../api/services/priceCalendar';
import { ApiError } from '../../api/client';
import { getApiErrorMessage } from '../../api/errorGuidance';

export function calendarErrorMessage(error: unknown, plan: CalendarPlan) {
  if (error instanceof ApiError && error.code === 'PRICE_CALENDAR_CALCULATION' && error.details && typeof error.details === 'object') {
    const detail = error.details as Record<string, unknown>;
    const rule = plan.rules.find(row => row.id === detail.ruleId);
    const date = typeof detail.date === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(detail.date) ? detail.date : '';
    if (rule && date && (detail.reason === 'negative' || detail.reason === 'missing_step')) {
      return `${date} 的“${rule.name}”：${detail.reason === 'negative' ? '计算后金额低于零，请减少优惠或调整基准。' : '引用的前序步骤在部分客群下未生效，请核对日期、客群和互斥组。'}`;
    }
  }
  return getApiErrorMessage(error, '价格计算失败，请检查活动配置。');
}
export const audienceOptions = [{ value: 'regular', label: '普通用户' }, { value: 'new', label: '新客' }, { value: 'returning', label: '老客' }];
export const ruleKinds = [{ value: 'percent', label: '百分比优惠' }, { value: 'flat', label: '直接立减' }, { value: 'threshold', label: '满额立减' }, { value: 'price', label: '指定销售价' }];
export function moneyInput(value: string): number | null {
  if (!value.trim()) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error('请输入非负金额，最多保留两位小数。');
  const [whole, decimal = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
  if (!Number.isSafeInteger(result) || result > 100_000_000) throw new Error('金额不能超过 100 万元。');
  return result;
}
export const inputAmount = (value: number | null) => value === null ? '' : String(value / 100);
export function dayAtPointer(clientX: number, left: number, width: number, dates: string[]) {
  if (!dates.length || width <= 0) return null;
  return dates[Math.max(0, Math.min(dates.length - 1, Math.floor((clientX - left) / width * dates.length)))]!;
}
export function reorderRule(plan: CalendarPlan, id: string, delta: number): CalendarPlan {
  const rules = [...plan.rules], index = rules.findIndex(row => row.id === id), next = index + delta;
  if (index < 0 || next < 0 || next >= rules.length) return plan;
  [rules[index], rules[next]] = [rules[next]!, rules[index]!];
  return { ...plan, rules };
}
export function dependencyIssue(rules: CalendarRule[]): string | null {
  const visiting = new Set<string>(), visited = new Set<string>();
  function visit(rule: CalendarRule): string | null {
    if (visiting.has(rule.id)) return `“${rule.name}”存在循环依赖，请取消相互引用。`;
    if (visited.has(rule.id) || rule.archived) return null;
    visiting.add(rule.id);
    for (const basis of [...(rule.kind === 'percent' ? [rule.basis] : []), ...(rule.kind === 'threshold' ? [rule.thresholdBasis] : [])]) {
      if (basis.kind !== 'step') continue;
      const related = rules.find(row => row.id === basis.ruleId);
      if (!related || related.archived) return `“${rule.name}”引用的步骤不存在或已归档。`;
      const issue = visit(related); if (issue) return issue;
      if (rules.indexOf(related) >= rules.indexOf(rule)) return `“${rule.name}”须排在“${related.name}”之后，或修改计算基准。`;
    }
    visiting.delete(rule.id); visited.add(rule.id); return null;
  }
  for (const rule of rules) { const issue = visit(rule); if (issue) return issue; }
  return null;
}
