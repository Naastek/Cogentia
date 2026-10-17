import { useEffect, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Button, DateText, MoneyText, SectionHeader, Tooltip } from '@ds';
import type { CalendarAudience, CalendarDay, CalendarRule } from '../../api/services/priceCalendar';
import { audienceOptions, dayAtPointer } from './calendarModel';

export function PriceCalendarCharts({ days, rules, selectedDate, audience, onDate, onRule }: {
  days: CalendarDay[]; rules: CalendarRule[]; selectedDate: string; audience: CalendarAudience;
  onDate: (date: string) => void; onRule: (rule: CalendarRule) => void;
}) {
  const [hoverDate, setHoverDate] = useState<string | null>(null);
  const [tooltipPlot, setTooltipPlot] = useState<'prices' | 'activities' | null>(null);
  const [inspectedSeries, setInspectedSeries] = useState<CalendarAudience | null>(null);
  useEffect(() => { setHoverDate(null); setInspectedSeries(null); setTooltipPlot(null); }, [days, audience]);
  function dismiss() { setHoverDate(null); setInspectedSeries(null); setTooltipPlot(null); }
  if (!days.length) return null;
  const dates = days.map(day => day.date), selectedIndex = dates.indexOf(selectedDate);
  const hoverIndex = hoverDate ? dates.indexOf(hoverDate) : -1;
  const plotWidth = Math.max(480, days.length * 20);
  const x = (i: number) => (i + .5) / days.length * 1000;
  const maxPrice = Math.max(1, ...days.flatMap(day => audienceOptions.map(option => day.scenarios[option.value as CalendarAudience].priceCents ?? 0))) * 1.12;
  const y = (cents: number) => 170 - cents / maxPrice * 150;
  const colors = ['var(--chart-categorical-1)', 'var(--chart-categorical-2)', 'var(--chart-categorical-3)'];
  function pointer(event: MouseEvent<HTMLDivElement>, select: boolean, prices = false) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const date = dayAtPointer(event.clientX, bounds.left, bounds.width, dates);
    if (date) {
      setHoverDate(date); if (select) onDate(date);
      if (prices) {
        const day = days[dates.indexOf(date)]!;
        const pointerY = (event.clientY - bounds.top) / bounds.height * 195;
        const nearest = audienceOptions.map(option => {
          const series = option.value as CalendarAudience, value = day.scenarios[series].priceCents;
          return { series, distance: value === null ? Infinity : Math.abs(y(value) - pointerY) };
        }).sort((a, b) => a.distance - b.distance)[0]!;
        setInspectedSeries(nearest.distance <= 8 ? nearest.series : null);
        setTooltipPlot('prices');
      }
    }
  }
  function keyboard(event: KeyboardEvent<HTMLDivElement>, prices = false) {
    if (event.key === 'Escape') { event.preventDefault(); dismiss(); return; }
    if (prices && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      const current = audienceOptions.findIndex(option => option.value === (inspectedSeries ?? audience));
      setInspectedSeries(audienceOptions[(current + (event.key === 'ArrowDown' ? 1 : 2)) % 3]!.value as CalendarAudience);
      setHoverDate(null); setTooltipPlot('prices'); return;
    }
    const change = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? dates.length - 1 : Math.max(0, Math.min(dates.length - 1, selectedIndex + change));
    if (change || event.key === 'Home' || event.key === 'End') { event.preventDefault(); onDate(dates[index]!); setHoverDate(null); setTooltipPlot(prices ? 'prices' : 'activities'); if (prices) setInspectedSeries(current => current ?? audience); }
  }
  const tooltipDay = days[Math.max(0, hoverIndex >= 0 ? hoverIndex : selectedIndex)]!;
  const tooltip = <div className="price-calendar__tooltip"><DateText value={tooltipDay.date} />{audienceOptions.map(option => <div key={option.value} className={option.value === inspectedSeries ? 'price-calendar__tooltip-selected' : inspectedSeries ? 'price-calendar__tooltip-muted' : ''}>{option.label} <MoneyText value={tooltipDay.scenarios[option.value as CalendarAudience].priceCents === null ? null : tooltipDay.scenarios[option.value as CalendarAudience].priceCents! / 100} /></div>)}</div>;
  const guides = (height: number) => <>
    {dates.map((date, i) => <line key={date} x1={i / dates.length * 1000} x2={i / dates.length * 1000} y1={0} y2={height} stroke="var(--chart-gridline)" vectorEffect="non-scaling-stroke" />)}
    {selectedIndex >= 0 ? <line x1={x(selectedIndex)} x2={x(selectedIndex)} y1={0} y2={height} stroke="var(--chart-primary)" strokeWidth={2} vectorEffect="non-scaling-stroke" /> : null}
    {hoverIndex >= 0 && hoverIndex !== selectedIndex ? <line x1={x(hoverIndex)} x2={x(hoverIndex)} y1={0} y2={height} stroke="var(--chart-axis)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" /> : null}
  </>;
  const pricePlot = <div aria-label="到手价变化，左右方向键选择日期，上下方向键选择系列" className="price-calendar__plot" onClick={event => pointer(event, true, true)} onMouseMove={event => pointer(event, false, true)} onMouseLeave={dismiss} onFocus={() => setInspectedSeries(audience)} onBlur={dismiss} onKeyDown={event => keyboard(event, true)} role="group" tabIndex={0}>
    <svg aria-hidden="true" viewBox="0 0 1000 195" preserveAspectRatio="none" className="price-calendar__price-svg">
      {guides(180)}
      {audienceOptions.map((option, s) => {
        let penDown = false;
        const path = days.map((day, i) => {
          const value = day.scenarios[option.value as CalendarAudience].priceCents;
          if (value === null) { penDown = false; return ''; }
          const start = i / days.length * 1000, end = (i + 1) / days.length * 1000;
          const command = penDown ? 'L' : 'M'; penDown = true; return `${command}${start},${y(value)} L${end},${y(value)}`;
        }).join(' ');
        return <path key={option.value} d={path} fill="none" stroke={colors[s]} strokeWidth={option.value === (inspectedSeries ?? audience) ? 3 : 1.5} strokeDasharray={s === 1 ? '8 3' : s === 2 ? '2 3' : undefined} vectorEffect="non-scaling-stroke" />;
      })}
    </svg>
  </div>;
  const activeRules = rules.filter(rule => !rule.archived);
  const height = Math.max(36, activeRules.length * 36);
  const activityPlot = <div aria-label="活动安排，左右方向键逐日选择" className="price-calendar__plot" onClick={event => pointer(event, true)} onMouseMove={event => pointer(event, false)} onMouseLeave={dismiss} onBlur={dismiss} onKeyDown={event => keyboard(event)} role="group" tabIndex={0}>
    <svg aria-hidden="true" viewBox={`0 0 1000 ${height}`} preserveAspectRatio="none" style={{ height }} className="price-calendar__activity-svg">
      {activeRules.map((rule, i) => {
        const indices = dates.flatMap((date, index) => date >= rule.from && date <= rule.to ? [index] : []);
        return indices.length ? <rect key={rule.id} x={indices[0]! / dates.length * 1000} y={i * 36 + 9} width={indices.length / dates.length * 1000} height={18} fill={rule.audiences.includes(audience) ? 'var(--chart-primary)' : 'var(--chart-accent)'} /> : null;
      })}
      {guides(height)}
    </svg>
  </div>;
  return <div className="price-calendar__chart-scroll ds-scrollarea">
    <div className="price-calendar__chart" style={{ minWidth: plotWidth + 160 }}>
      <SectionHeader title="到手价变化" meta={<div className="price-calendar__legend"><DateText value={selectedDate} />{audienceOptions.map((option, index) => <span key={option.value}><i aria-hidden="true" style={{ background: colors[index] }} />{option.label}</span>)}</div>} />
      <div className="price-calendar__chart-row">
        <div className="price-calendar__axis"><MoneyText value={maxPrice / 100} /><MoneyText value={0} /></div>
        <Tooltip tone="chart" open={tooltipPlot === 'prices'} onOpenChange={open => setTooltipPlot(open ? 'prices' : null)} trigger={pricePlot}>{tooltip}</Tooltip>
      </div>
      <div className="price-calendar__chart-row"><div /><div className="price-calendar__day-axis">{dates.map(date => <span key={date}>{date.slice(8)}</span>)}</div></div>
      <SectionHeader title="活动安排" />
      <div className="price-calendar__chart-row">
        <div>{activeRules.length ? activeRules.map(rule => <div key={rule.id} className="price-calendar__activity-name"><Button variant="ghost" onClick={() => onRule(rule)}>{rule.name}</Button></div>) : <span>暂无活动</span>}</div>
        <Tooltip tone="chart" open={tooltipPlot === 'activities'} onOpenChange={open => setTooltipPlot(open ? 'activities' : null)} trigger={activityPlot}>{tooltip}</Tooltip>
      </div>
      <div className="price-calendar__chart-row"><div /><div className="price-calendar__day-axis">{dates.map(date => <span key={date}>{date.slice(8)}</span>)}</div></div>
    </div>
  </div>;
}
