import { useState } from 'react';
import { ActionGroup, Button, Checkbox, DatePicker, FeedbackNotice, FormField, Input, Modal, SectionHeader, Select } from '@ds';
import type { CalendarProduct, CalendarRule, PriceBasis } from '../../api/services/priceCalendar';
import { audienceOptions, inputAmount, moneyInput, ruleKinds } from './calendarModel';

function BasisField({ label, value, rules, onChange, disabled }: {
  label: string; value: PriceBasis; rules: CalendarRule[]; onChange: (basis: PriceBasis) => void; disabled: boolean;
}) {
  const [fixedText, setFixedText] = useState(value.kind === 'fixed' ? inputAmount(value.amountCents) : '0');
  const selected = value.kind === 'step' ? `step:${value.ruleId}` : value.kind;
  return <div className="price-calendar__basis">
    <FormField label={label}><Select ariaLabel={label} disabled={disabled} value={selected}
      options={[{ value: 'listing', label: '平台上架价' }, { value: 'previous', label: '前一步计算后金额' }, { value: 'fixed', label: '指定基准金额' }, ...rules.filter(rule => !rule.archived).map(rule => ({ value: `step:${rule.id}`, label: `步骤：${rule.name}` }))]}
      onValueChange={next => { if (next === 'fixed') setFixedText('0'); onChange(next.startsWith('step:') ? { kind: 'step', ruleId: next.slice(5) } : next === 'fixed' ? { kind: 'fixed', amountCents: 0 } : { kind: next as 'listing' | 'previous' }); }} /></FormField>
    {value.kind === 'fixed' ? <FormField label="指定基准金额（元）"><Input aria-label="指定基准金额（元）" disabled={disabled} inputMode="decimal" value={fixedText} onChange={event => {
      setFixedText(event.target.value);
      try { onChange({ kind: 'fixed', amountCents: moneyInput(event.target.value) ?? NaN }); } catch { onChange({ kind: 'fixed', amountCents: NaN }); }
    }} /></FormField> : null}
  </div>;
}
export function CalendarRuleEditor({ initial, rules, products, readOnly, onClose, onApply }: {
  initial: CalendarRule; rules: CalendarRule[]; products: CalendarProduct[]; readOnly: boolean;
  onClose: () => void; onApply: (rule: CalendarRule) => void;
}) {
  const [rule, setRule] = useState(initial);
  const [value, setValue] = useState(inputAmount(initial.value));
  const [threshold, setThreshold] = useState(inputAmount(initial.thresholdCents));
  const [scopeAll, setScopeAll] = useState(!initial.productIds.length);
  const [error, setError] = useState<string | null>(null);
  const update = (patch: Partial<CalendarRule>) => setRule(current => ({ ...current, ...patch }));
  function apply() {
    try {
      const amount = moneyInput(value), thresholdAmount = moneyInput(threshold);
      if (!rule.name.trim()) throw new Error('请填写活动名称。');
      if (amount === null || thresholdAmount === null) throw new Error('请填写优惠数值和满减门槛，空白不视为零。');
      if (rule.kind === 'percent' && amount > 10000) throw new Error('优惠比例不能超过 100%。');
      if (!rule.from || !rule.to || rule.from > rule.to) throw new Error('请选择有效的生效日期。');
      if (!rule.audiences.length) throw new Error('请至少选择一种客群。');
      if (!scopeAll && !rule.productIds.length) throw new Error('请选择适用规格。');
      for (const basis of [rule.basis, rule.thresholdBasis]) if (basis.kind === 'fixed' && !Number.isSafeInteger(basis.amountCents)) throw new Error('请填写有效的指定基准金额，最多保留两位小数。');
      onApply({ ...rule, value: amount, thresholdCents: thresholdAmount, productIds: scopeAll ? [] : rule.productIds });
    } catch (caught) { setError(caught instanceof Error ? caught.message : '请检查填写内容。'); }
  }
  return <Modal open onOpenChange={open => { if (!open) onClose(); }} title={readOnly ? '活动规则' : '编辑活动规则'} size="lg">
    <div className="price-calendar__editor">
      <SectionHeader title={readOnly ? '活动规则' : '编辑活动规则'} />
      <div className="price-calendar__form-grid">
        <FormField label="活动名称"><Input aria-label="活动名称" disabled={readOnly} value={rule.name} onChange={event => update({ name: event.target.value })} /></FormField>
        <FormField label="生效日期（含首尾两天）"><DatePicker mode="range" ariaLabel="活动生效日期" disabled={readOnly} defaultView="exact" value={{ from: rule.from, to: rule.to }} onValueChange={range => update({ from: range.from, to: range.to })} /></FormField>
        <FormField label="优惠类型"><Select ariaLabel="优惠类型" disabled={readOnly} value={rule.kind} options={ruleKinds} onValueChange={kind => update({ kind: kind as CalendarRule['kind'], basis: { kind: 'previous' }, thresholdBasis: { kind: 'previous' } })} /></FormField>
        <FormField label={rule.kind === 'percent' ? '减免比例（%）' : rule.kind === 'price' ? '指定销售价（元）' : '减免金额（元）'} hint={rule.kind === 'percent' ? '例如减免 10% 即按 9 折计价。' : undefined}><Input aria-label="优惠数值" disabled={readOnly} inputMode="decimal" value={value} onChange={event => setValue(event.target.value)} /></FormField>
        {rule.kind === 'percent' ? <BasisField label="折扣计算基准" disabled={readOnly} value={rule.basis} rules={rules.filter(row => row.id !== rule.id)} onChange={basis => update({ basis })} /> : null}
        {rule.kind === 'threshold' ? <><FormField label="满减门槛（元）"><Input aria-label="满减门槛（元）" disabled={readOnly} inputMode="decimal" value={threshold} onChange={event => setThreshold(event.target.value)} /></FormField><BasisField label="满减门槛基准" disabled={readOnly} value={rule.thresholdBasis} rules={rules.filter(row => row.id !== rule.id)} onChange={thresholdBasis => update({ thresholdBasis })} /></> : null}
        <FormField label="互斥组" hint="同组按当前顺序选择首个满足条件的活动；留空可叠加。"><Input aria-label="互斥组" disabled={readOnly} value={rule.exclusiveGroup} onChange={event => update({ exclusiveGroup: event.target.value })} /></FormField>
      </div>
      <SectionHeader title="适用客群" />
      <ActionGroup>{audienceOptions.map(option => <Checkbox key={option.value} label={option.label} disabled={readOnly} checked={rule.audiences.includes(option.value as CalendarRule['audiences'][number])} onChange={event => update({ audiences: event.target.checked ? [...rule.audiences, option.value as CalendarRule['audiences'][number]] : rule.audiences.filter(audience => audience !== option.value) })} />)}</ActionGroup>
      <SectionHeader title="适用产品与规格" />
      <Checkbox label="全店产品及规格" checked={scopeAll} disabled={readOnly} onChange={event => setScopeAll(event.target.checked)} />
      {!scopeAll ? <div className="price-calendar__product-options ds-scrollarea">{products.map(product => <Checkbox key={product.id} disabled={readOnly} label={`${product.name} · ${product.specification || product.code}`} checked={rule.productIds.includes(product.id)} onChange={event => update({ productIds: event.target.checked ? [...rule.productIds, product.id] : rule.productIds.filter(id => id !== product.id) })} />)}</div> : null}
      {error ? <FeedbackNotice tone="error">{error}</FeedbackNotice> : null}
      <ActionGroup><Button variant="secondary" onClick={onClose}>关闭</Button>{!readOnly ? <Button onClick={apply}>应用规则</Button> : null}</ActionGroup>
    </div>
  </Modal>;
}
