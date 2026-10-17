import { useState } from 'react';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PriceCalendarCharts } from './PriceCalendarCharts';
import { calendarErrorMessage, dayAtPointer, dependencyIssue, moneyInput, reorderRule } from './calendarModel';
import { ApiError } from '../../api/client';
import type { CalendarDay, CalendarRule } from '../../api/services/priceCalendar';

const rules: CalendarRule[] = [
  { id: 'a', name: '首步', productIds: [], from: '2026-10-01', to: '2026-10-03', audiences: ['regular', 'new', 'returning'], kind: 'percent', value: 1000, basis: { kind: 'listing' }, thresholdCents: 0, thresholdBasis: { kind: 'previous' }, exclusiveGroup: '', archived: false },
  { id: 'b', name: '次步', productIds: [], from: '2026-10-01', to: '2026-10-03', audiences: ['new'], kind: 'percent', value: 500, basis: { kind: 'step', ruleId: 'a' }, thresholdCents: 0, thresholdBasis: { kind: 'previous' }, exclusiveGroup: '', archived: false }
];
const calculation = { listingCents: 10000, priceCents: 9000, steps: [], error: null };
const days: CalendarDay[] = ['01', '02', '03'].map(day => ({ date: `2026-10-${day}`, scenarios: { regular: calculation, new: calculation, returning: calculation } }));
function Harness() {
  const [date, setDate] = useState(days[0]!.date);
  return <><output aria-label="当前选择">{date}</output><PriceCalendarCharts days={days} rules={rules} selectedDate={date} audience="regular" onDate={setDate} onRule={() => undefined} /></>;
}
describe('price calendar selection and edit helpers', () => {
  it('selects every day from both entire chart bodies and shares keyboard selection', () => {
    render(<Harness />);
    const price = screen.getByRole('group', { name: /到手价变化/ });
    const activity = screen.getByRole('group', { name: /活动安排/ });
    for (const plot of [price, activity]) {
      plot.getBoundingClientRect = () => ({ left: 100, width: 300, top: 0, bottom: 200, right: 400, height: 200, x: 100, y: 0, toJSON: () => ({}) });
      for (const [index, x] of [101, 250, 399].entries()) {
        fireEvent.click(plot, { clientX: x, clientY: 190 });
        expect(screen.getByLabelText('当前选择')).toHaveTextContent(days[index]!.date);
      }
    }
    fireEvent.keyDown(price, { key: 'Home' });
    fireEvent.keyDown(activity, { key: 'ArrowRight' });
    expect(screen.getByLabelText('当前选择')).toHaveTextContent('2026-10-02');
    expect(dayAtPointer(999, 100, 300, days.map(day => day.date))).toBe('2026-10-03');
    expect(dayAtPointer(99, 100, 300, days.map(day => day.date))).toBe('2026-10-01');
  });
  it('inspects the pointed series independently of the bill audience and supports keyboard series navigation', async () => {
    const distinct = days.map(day => ({ ...day, scenarios: {
      regular: { ...calculation, priceCents: 10000 }, new: { ...calculation, priceCents: 8000 }, returning: { ...calculation, priceCents: 6000 }
    } }));
    const props = { days: distinct, rules, selectedDate: days[0]!.date, audience: 'new' as const, onDate: () => undefined, onRule: () => undefined };
    const { rerender } = render(<PriceCalendarCharts {...props} />);
    const plot = screen.getByRole('group', { name: /到手价变化/ });
    plot.getBoundingClientRect = () => ({ left: 0, width: 300, top: 0, bottom: 195, right: 300, height: 195, x: 0, y: 0, toJSON: () => ({}) });
    const selected = (name: string) => expect(within(screen.getByRole('tooltip')).getByText(name)).toHaveClass('price-calendar__tooltip-selected');
    fireEvent.mouseMove(plot, { clientX: 50, clientY: 170 - 10000 / 11200 * 150 });
    selected('普通用户');
    fireEvent.mouseMove(plot, { clientX: 50, clientY: 170 - 6000 / 11200 * 150 });
    selected('老客');
    fireEvent.mouseLeave(plot);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    fireEvent.focus(plot); selected('新客');
    fireEvent.keyDown(plot, { key: 'ArrowDown' }); selected('老客');
    fireEvent.keyDown(plot, { key: 'ArrowUp' }); selected('新客');
    fireEvent.keyDown(plot, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    fireEvent.keyDown(plot, { key: 'ArrowDown' }); selected('老客');
    fireEvent.blur(plot);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    fireEvent.mouseMove(plot, { clientX: 50, clientY: 36 }); selected('普通用户');
    rerender(<PriceCalendarCharts {...props} days={[...distinct]} />);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
  });
  it('keeps precision, makes reorder observable, and rejects forward/cyclic dependencies', () => {
    expect(moneyInput('1.01')).toBe(101);
    expect(moneyInput('')).toBeNull();
    expect(moneyInput('0')).toBe(0);
    expect(() => moneyInput('1.001')).toThrow();
    expect(() => moneyInput('-1')).toThrow();
    expect(dependencyIssue(rules)).toBeNull();
    const reordered = reorderRule({ rules, listings: [] }, 'b', -1);
    expect(reordered.rules[0]?.id).toBe('b');
    expect(dependencyIssue(reordered.rules)).toContain('须排在');
    expect(rules[0]?.id).toBe('a');
    expect(dependencyIssue([{ ...rules[0]!, basis: { kind: 'step', ruleId: 'b' } }, rules[1]!])).toContain('循环');
  });
  it('uses only reviewed message templates and locally known rule names for errors', () => {
    const error = new ApiError(422, 'PRICE_CALENDAR_CALCULATION', 'untrusted diagnostics', { ruleId: 'a', date: '2026-10-01', reason: 'negative' });
    expect(calendarErrorMessage(error, { listings: [], rules })).toContain('首步');
    expect(calendarErrorMessage(error, { listings: [], rules })).not.toContain('untrusted');
    expect(calendarErrorMessage(new Error('private diagnostics'), { listings: [], rules })).not.toContain('private');
  });
});
