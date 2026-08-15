import { render } from '@testing-library/react';
import { Bar, ComposedChart, Line, XAxis, YAxis } from 'recharts';
import { describe, expect, it } from 'vitest';
import { trendTotalLabelCalloutLayout, trendTotalLabelCollisionIndices, trendTotalLabelPlan } from './salesTrendPresentation';
import { TrendTotalLabelList } from './trendTotalLabel';

function buildRows(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    periodStart: `2026-07-${String(index + 1).padStart(2, '0')}`,
    quantity: 900 + index * 17,
    amountCents: 1_000_000 + index * 12_345
  }));
}

const formatRoundedAmount = (value: number) => `¥${Math.round(value / 100).toLocaleString('zh-CN')}`;

function renderChart(rowCount: number, availableWidth: number) {
  const data = buildRows(rowCount);
  const samples = data.map((row) => formatRoundedAmount(row.amountCents));
  const plan = trendTotalLabelPlan({ availableHeight: 380, availableWidth, samples, values: data.map((row) => row.amountCents) });
  const view = render(
    <ComposedChart data={data} height={460} width={availableWidth + 80}>
      <XAxis dataKey="periodStart" />
      <YAxis yAxisId="amount" />
      <Bar dataKey="amountCents" isAnimationActive={false} yAxisId="amount">
        <TrendTotalLabelList calloutIndices={plan.calloutIndices} calloutLanes={plan.calloutLanes} categoryCount={data.length} collisionIndices={plan.collisionIndices} format={formatRoundedAmount} laneCount={plan.laneCount} metric="amount" />
      </Bar>
    </ComposedChart>
  );
  const labels = Array.from(view.container.querySelectorAll('text')).filter((node) => /^¥[\d,]+$/.test(node.textContent ?? ''));
  return { data, labels, plan, samples, view };
}

describe('trend total labels never overlap', () => {
  it('reads the real total from a transparent line overlay and rounds it to whole yuan', () => {
    const data = buildRows(3);
    const view = render(
      <ComposedChart data={data} height={460} width={900}>
        <XAxis dataKey="periodStart" />
        <YAxis yAxisId="amount" />
        <Line dataKey="amountCents" dot={false} isAnimationActive={false} stroke="transparent" yAxisId="amount">
          <TrendTotalLabelList calloutIndices={[1]} categoryCount={data.length} collisionIndices={[1]} format={formatRoundedAmount} laneCount={4} metric="amount" />
        </Line>
      </ComposedChart>
    );
    const labels = Array.from(view.container.querySelectorAll('text')).map((node) => node.textContent).filter((text) => text?.startsWith('¥'));
    expect(labels).toEqual(data.map((row) => formatRoundedAmount(row.amountCents)));
  });

  it('keeps every bar labelled horizontally when slots are wide enough', () => {
    const { data, labels, plan } = renderChart(6, 820);
    expect(plan.calloutIndices).toEqual([]);
    expect(labels.length).toBe(data.length);
    expect(labels.every((node) => !(node.getAttribute('transform') ?? '').includes('rotate'))).toBe(true);
  });

  it('keeps crowded totals horizontal and connects staggered labels with leader lines', () => {
    const { data, labels, plan, view } = renderChart(31, 820);
    expect(plan.calloutIndices.length).toBeGreaterThan(0);
    expect(labels.length).toBeLessThan(data.length);
    expect(labels.every((node) => !(node.getAttribute('transform') ?? '').includes('rotate'))).toBe(true);
    expect(labels.map((node) => node.getAttribute('y')).filter(Boolean).length).toBe(labels.length);
    expect(view.container.querySelectorAll('.sales-volume__chart-total-leader')).toHaveLength(plan.calloutIndices.length);
    expect(labels.length).toBe(plan.directIndices.length + plan.calloutIndices.length);
  });

  it('places callouts in fixed lanes whose labels do not overlap horizontally', () => {
    const { plan, samples } = renderChart(45, 1_280);
    expect(plan.laneCount).toBe(3);
    const labelsByLane = new Map<number, number[]>();
    for (const index of plan.calloutIndices) {
      const lane = plan.calloutLanes[index]!;
      labelsByLane.set(lane, [...(labelsByLane.get(lane) ?? []), index]);
    }
    for (const laneIndices of labelsByLane.values()) {
      const sorted = laneIndices.sort((left, right) => left - right);
      expect(sorted.every((index, order) => {
        if (order === 0) return true;
        const previous = sorted[order - 1]!;
        const distance = (index - previous) * (1_280 / 45);
        const required = ((samples[index]?.length ?? 0) * 8 + (samples[previous]?.length ?? 0) * 8) / 2 + 16;
        return distance >= required;
      })).toBe(true);
    }
  });

  it('caps callouts at two lanes and sparsifies a long narrow day-level range', () => {
    const { data, labels, plan } = renderChart(90, 320);
    expect(plan.laneCount).toBe(2);
    expect(plan.calloutIndices.length).toBeLessThan(plan.collisionIndices.length);
    expect(labels.length).toBe(plan.directIndices.length + plan.calloutIndices.length);
    expect(labels.length).toBeLessThan(data.length / 2);
  });

  it('keeps direct labels without leaders when neighboring bars differ enough in height', () => {
    const values = [18_000, 9_000, 17_500, 8_500].map((yuan) => yuan * 100);
    const samples = values.map(formatRoundedAmount);
    expect(trendTotalLabelCollisionIndices({ availableHeight: 380, availableWidth: 280, samples, values })).toEqual([]);
  });

  it('keeps callout lanes fixed above the plot regardless of bar height', () => {
    const lowBar = trendTotalLabelCalloutLayout({ categoryCount: 4, displayStep: 1, index: 1, lane: 0, laneCount: 2, width: 20, x: 20, y: 300 });
    const highBar = trendTotalLabelCalloutLayout({ categoryCount: 4, displayStep: 1, index: 2, lane: 0, laneCount: 2, width: 20, x: 40, y: 80 });
    expect(lowBar.labelY).toBe(highBar.labelY);
    expect(lowBar.labelY).toBe(14);
  });

  it('always keeps latest, maximum, and minimum values visible in a dense range', () => {
    const values = [12_384, 10_082, 14_984, 9_949, 19_092, 13_528, 18_630, 12_964].map((yuan) => yuan * 100);
    const samples = values.map(formatRoundedAmount);
    const plan = trendTotalLabelPlan({ availableHeight: 380, availableWidth: 260, samples, values });
    const visibleIndices = new Set([...plan.directIndices, ...plan.calloutIndices]);
    expect(visibleIndices.has(values.length - 1)).toBe(true);
    expect(visibleIndices.has(values.indexOf(Math.max(...values)))).toBe(true);
    expect(visibleIndices.has(values.indexOf(Math.min(...values)))).toBe(true);
  });

  it('avoids a flash of every label before the chart has been measured', () => {
    const values = buildRows(45).map((row) => row.amountCents);
    const plan = trendTotalLabelPlan({ availableHeight: 0, availableWidth: 0, samples: values.map(formatRoundedAmount), values });
    expect(plan.directIndices.length).toBeLessThanOrEqual(4);
    expect(plan.collisionIndices.length).toBeGreaterThan(40);
  });
});
