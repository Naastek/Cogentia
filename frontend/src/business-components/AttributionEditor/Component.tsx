import { MoneyText, PercentText, StatusBadge } from '@ds/primitives';
import type { AttributionEditorProps } from './types';

export function AttributionEditor({ totalAmount, attributions, requireSumTo = 100, locked = false }: AttributionEditorProps) {
  const totalRatio = attributions.reduce((sum, item) => sum + item.ratio, 0);
  return (
    <section className="bc-placeholder">
      <div className="ds-field">
        <strong>业绩归因编辑器</strong>
        {locked ? <StatusBadge status="已锁账" size="sm" /> : null}
      </div>
      {attributions.map((item) => (
        <div className="ds-field" key={item.userId}>
          <span>{item.userName}</span>
          <PercentText value={item.ratio} />
          <MoneyText value={item.amount ?? (totalAmount * item.ratio) / 100} />
        </div>
      ))}
      <span className={totalRatio === requireSumTo ? 'ds-value--trend-flat' : 'ds-value--negative'}>
        合计 <PercentText value={totalRatio} /> / 目标 {requireSumTo}%
      </span>
    </section>
  );
}
