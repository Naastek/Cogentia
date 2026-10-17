import { z } from 'zod';

type CalculationIssue = { ruleId: string; reason: 'missing_step' | 'negative'; date?: string };
export class PriceCalendarError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: CalculationIssue) { super(message); }
}
export function invalid(message: string, code = 'PRICE_CALENDAR_INVALID', details?: CalculationIssue): never {
  throw new PriceCalendarError(422, code, message, details);
}
export const dateSchema = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).refine(value => {
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}, '请选择有效日期');
const id = z.string().min(1).max(120);
const cents = z.number().int().min(0).max(100_000_000);
const basisSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('listing') }).strict(),
  z.object({ kind: z.literal('previous') }).strict(),
  z.object({ kind: z.literal('step'), ruleId: id }).strict(),
  z.object({ kind: z.literal('fixed'), amountCents: cents }).strict()
]);
export const ruleSchema = z.object({
  id, name: z.string().trim().min(1).max(100), productIds: z.array(id).max(500),
  from: dateSchema, to: dateSchema, audiences: z.array(z.enum(['regular', 'new', 'returning'])).min(1).max(3),
  kind: z.enum(['percent', 'flat', 'threshold', 'price']), value: cents,
  basis: basisSchema, thresholdCents: cents, thresholdBasis: basisSchema,
  exclusiveGroup: z.string().trim().max(60), archived: z.boolean()
}).strict();
export const planSchema = z.object({
  listings: z.array(z.object({ id, productId: id, from: dateSchema, to: dateSchema, priceCents: cents.nullable() }).strict()).max(1000),
  rules: z.array(ruleSchema).max(100)
}).strict();
export type Basis = z.infer<typeof basisSchema>;
export type PriceRule = z.infer<typeof ruleSchema>;
export type PricePlan = z.infer<typeof planSchema>;
export type Audience = 'regular' | 'new' | 'returning';
export const audiences: Audience[] = ['regular', 'new', 'returning'];
export function nextDay(date: string): string { return new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10); }
export function days(from: string, to: string, limit = 366): string[] {
  if (!dateSchema.safeParse(from).success || !dateSchema.safeParse(to).success || from > to) invalid('请选择有效且顺序正确的日期范围。');
  const count = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  if (count > limit) invalid(`单个日期范围最多 ${limit} 天。`);
  return Array.from({ length: count }, (_, i) => new Date(Date.parse(from) + i * 86400000).toISOString().slice(0, 10));
}
const matchesProduct = (rule: PriceRule, productId: string) => !rule.productIds.length || rule.productIds.includes(productId);
const within = (row: { from: string; to: string }, date: string) => row.from <= date && date <= row.to;
export type CalculationStep = {
  ruleId: string; name: string; status: 'applied' | 'skipped'; reason: string;
  beforeCents: number; basisCents: number | null; thresholdBasisCents: number | null;
  reductionCents: number; afterCents: number; kind: PriceRule['kind']; value: number;
};
export type Calculation = { priceCents: number | null; listingCents: number | null; steps: CalculationStep[]; error: string | null; issue?: CalculationIssue };
export function calculate(plan: PricePlan, productId: string, date: string, audience: Audience): Calculation {
  const listing = plan.listings.find(item => item.productId === productId && within(item, date));
  const listingCents = listing?.priceCents ?? null;
  if (listingCents === null) return { priceCents: null, listingCents, steps: [], error: '该日期尚未填写上架价。' };
  let price = listingCents;
  const results = new Map<string, number>();
  const groups = new Map<string, string>();
  const steps: CalculationStep[] = [];
  function basisAmount(basis: Basis, rule: PriceRule) {
    if (basis.kind === 'listing') return listingCents!;
    if (basis.kind === 'previous') return price;
    if (basis.kind === 'fixed') return basis.amountCents;
    const result = results.get(basis.ruleId);
    if (result === undefined) invalid(`“${rule.name}”引用的前序步骤在该日期或客群未生效，请调整适用范围、日期或互斥组。`, 'PRICE_CALENDAR_DEPENDENCY', { ruleId: rule.id, reason: 'missing_step' });
    return result;
  }
  try {
    for (const rule of plan.rules) {
      if (rule.archived || !matchesProduct(rule, productId)) continue;
      let reason = !within(rule, date) ? '不在生效日期内' : !rule.audiences.includes(audience) ? '不适用当前客群'
        : rule.exclusiveGroup && groups.has(rule.exclusiveGroup) ? `与“${groups.get(rule.exclusiveGroup)}”互斥` : '';
      const step: CalculationStep = { ruleId: rule.id, name: rule.name, status: 'skipped', reason,
        beforeCents: price, basisCents: null, thresholdBasisCents: null, reductionCents: 0, afterCents: price, kind: rule.kind, value: rule.value };
      if (reason) { steps.push(step); continue; }
      const basis = rule.kind === 'percent' ? basisAmount(rule.basis, rule) : price;
      step.basisCents = basis;
      if (rule.kind === 'threshold') {
        const thresholdBasis = basisAmount(rule.thresholdBasis, rule);
        step.thresholdBasisCents = thresholdBasis;
        if (thresholdBasis < rule.thresholdCents) reason = '未达到满减门槛';
      }
      if (reason) { steps.push({ ...step, reason }); continue; }
      const reduction = rule.kind === 'percent' ? Number((BigInt(basis) * BigInt(rule.value) + 5000n) / 10000n)
        : rule.kind === 'price' ? price - rule.value : rule.value;
      if (price - reduction < 0) invalid(`“${rule.name}”计算后金额为负，请减少优惠或修改计算基准。`, 'PRICE_CALENDAR_NEGATIVE', { ruleId: rule.id, reason: 'negative' });
      price -= reduction;
      results.set(rule.id, price);
      if (rule.exclusiveGroup) groups.set(rule.exclusiveGroup, rule.name);
      steps.push({ ...step, status: 'applied', reductionCents: reduction, afterCents: price });
    }
    return { priceCents: price, listingCents, steps, error: null };
  } catch (error) {
    if (!(error instanceof PriceCalendarError)) throw error;
    return { priceCents: null, listingCents, steps, error: error.message, issue: error.details };
  }
}

export function validatePlan(input: unknown): PricePlan {
  const parsed = planSchema.safeParse(input);
  if (!parsed.success) invalid('请检查活动名称、日期、金额和适用范围；金额必须是有效的非负整数分。');
  const plan = parsed.data;
  const ids = [...plan.listings, ...plan.rules].map(row => row.id);
  if (new Set(ids).size !== ids.length) invalid('活动或上架价记录编号重复。');
  for (const listing of plan.listings) days(listing.from, listing.to);
  for (const productId of new Set(plan.listings.map(row => row.productId))) {
    const rows = plan.listings.filter(row => row.productId === productId).sort((a, b) => a.from.localeCompare(b.from));
    if (rows.some((row, i) => i > 0 && row.from <= rows[i - 1]!.to)) invalid('同一规格的上架价日期不能重叠，请先调整原时段。');
  }
  const ruleById = new Map(plan.rules.map(row => [row.id, row]));
  const dependencies = (rule: PriceRule) => [...(rule.kind === 'percent' ? [rule.basis] : []), ...(rule.kind === 'threshold' ? [rule.thresholdBasis] : [])]
    .flatMap(basis => basis.kind === 'step' ? [basis.ruleId] : []);
  const visiting = new Set<string>(), visited = new Set<string>();
  function visit(rule: PriceRule) {
    if (visiting.has(rule.id)) invalid(`“${rule.name}”存在循环依赖，请取消相互引用。`, 'PRICE_CALENDAR_DEPENDENCY');
    if (visited.has(rule.id) || rule.archived) return;
    visiting.add(rule.id);
    for (const key of dependencies(rule)) {
      const prior = ruleById.get(key);
      if (!prior || prior.archived) invalid(`“${rule.name}”引用的步骤不存在或已归档。`, 'PRICE_CALENDAR_DEPENDENCY');
      visit(prior);
    }
    visiting.delete(rule.id); visited.add(rule.id);
  }
  for (const [index, rule] of plan.rules.entries()) {
    days(rule.from, rule.to);
    if (new Set(rule.productIds).size !== rule.productIds.length || new Set(rule.audiences).size !== rule.audiences.length) invalid('适用商品或客群不能重复。');
    if (rule.kind === 'percent' && rule.value > 10000) invalid('优惠比例必须在 0% 到 100% 之间。');
    if (rule.archived) continue;
    visit(rule);
    for (const key of dependencies(rule)) if (plan.rules.findIndex(row => row.id === key) >= index)
      invalid(`“${rule.name}”必须排在“${ruleById.get(key)!.name}”之后。重排后请调整计算基准。`, 'PRICE_CALENDAR_DEPENDENCY');
  }
  // Every possible change point is checked, including dates outside the currently displayed range.
  for (const productId of new Set(plan.listings.map(row => row.productId))) {
    const relevant = [...plan.listings.filter(row => row.productId === productId), ...plan.rules.filter(rule => !rule.archived && matchesProduct(rule, productId))];
    const boundaries = new Set(relevant.flatMap(row => [row.from, nextDay(row.to)]));
    for (const date of boundaries) for (const audience of audiences) {
      const calculation = calculate(plan, productId, date, audience);
      if (calculation.listingCents !== null && calculation.error) invalid(`${date}：${calculation.error}`, 'PRICE_CALENDAR_CALCULATION', calculation.issue ? { ...calculation.issue, date } : undefined);
    }
  }
  return plan;
}

export function preview(plan: PricePlan, productId: string, from: string, to: string) {
  return days(from, to, 93).map(date => ({ date, scenarios: Object.fromEntries(audiences.map(audience => [audience, calculate(plan, productId, date, audience)])) as Record<Audience, Calculation> }));
}
