import { useState } from 'react';
import { ActionGroup, Button, DatePicker, FeedbackNotice, FormField, Input, Modal, SectionHeader } from '@ds';
import type { CalendarListing } from '../../api/services/priceCalendar';
import { inputAmount, moneyInput } from './calendarModel';

export function CalendarPriceEditor({ initial, onClose, onApply }: {
  initial: CalendarListing; onClose: () => void; onApply: (listing: CalendarListing) => void;
}) {
  const [amount, setAmount] = useState(inputAmount(initial.priceCents));
  const [range, setRange] = useState({ from: initial.from, to: initial.to });
  const [error, setError] = useState<string | null>(null);
  function apply() {
    try {
      const priceCents = moneyInput(amount);
      if (!range.from || !range.to || range.from > range.to) throw new Error('请选择有效日期范围。');
      onApply({ ...initial, ...range, priceCents });
    } catch (caught) { setError(caught instanceof Error ? caught.message : '请检查上架价。'); }
  }
  return <Modal open onOpenChange={open => { if (!open) onClose(); }} title="编辑平台上架价">
    <div className="price-calendar__editor">
      <SectionHeader title="编辑平台上架价" />
      <FormField label="上架价（元）" hint="留空表示尚未确认；明确填写 0 才表示零元。"><Input aria-label="上架价（元）" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></FormField>
      <FormField label="生效日期"><DatePicker mode="range" defaultView="exact" ariaLabel="上架价生效日期" value={range} onValueChange={setRange} /></FormField>
      {error ? <FeedbackNotice tone="error">{error}</FeedbackNotice> : null}
      <ActionGroup><Button variant="secondary" onClick={onClose}>取消</Button><Button onClick={apply}>应用上架价</Button></ActionGroup>
    </div>
  </Modal>;
}
