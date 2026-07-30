import { MoneyText, PercentText } from '@ds/primitives';
import { EmptyState, ErrorState, LoadingState } from '@ds/components';
import type { ProfitWaterfallProps, WaterfallStep } from './types';

function percentOfBase(step: WaterfallStep, base: number) {
  if (base === 0) {
    return 0;
  }
  return (step.value / base) * 100;
}

export function ProfitWaterfall({
  steps,
  mode = 'amount',
  caliperNote = '店铺贡献利润为经营估算，≠ 财务净利润',
  loading,
  error,
  sensitive,
  onStepClick
}: ProfitWaterfallProps) {
  if (loading) {
    return <LoadingState description="正在汇总收入、成本与费用归因。" label="正在加载利润瀑布" skeleton={{ rows: 1, variant: 'chart' }} />;
  }
  if (error) {
    return <ErrorState description={error} />;
  }
  if (steps.length === 0) {
    return <EmptyState title="暂无利润链路数据" />;
  }

  const base = Math.abs(steps[0]?.value ?? 0);
  const max = Math.max(...steps.map((step) => Math.abs(step.value)), 1);

  return (
    <section className="bc-waterfall">
      <span className="ds-chip bc-waterfall__note">{caliperNote}</span>
      <div className="bc-waterfall__chart ds-scrollarea">
        {steps.map((step) => {
          const height = `${Math.max(8, (Math.abs(step.value) / max) * 100)}%`;
          return (
            <button className="bc-waterfall__step" data-type={step.type} key={step.key} onClick={() => onStepClick?.(step)} type="button">
              <div className="bc-waterfall__bar" style={{ height }} />
              <strong>{step.label}</strong>
              {mode === 'percent' ? (
                <PercentText value={percentOfBase(step, base)} />
              ) : (
                <MoneyText value={step.value} colored sensitive={sensitive} />
              )}
              <PercentText value={percentOfBase(step, base)} />
            </button>
          );
        })}
      </div>
    </section>
  );
}
