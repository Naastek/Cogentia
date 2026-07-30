import { DateText, MoneyText, PercentText, StatusBadge } from '@ds/primitives';
import type { CommissionRuleEditorProps } from './types';

const baseLabels = {
  net_sales: '净销售额',
  gross_profit: '产品毛利',
  channel_profit: '店铺贡献利润'
};

const modelLabels = {
  cps: 'CPS 比例佣金',
  fixed_fee: '固定费用',
  fixed_plus_cps: '固定费用 + CPS',
  tiered: '阶梯佣金',
  platform_managed: '平台托管',
  sample_barter: '样品置换'
};

const modeLabels = {
  create: '新增',
  newVersion: '新版本',
  view: '查看'
};

export function CommissionRuleEditor({ rule, mode }: CommissionRuleEditorProps) {
  return (
    <section className="bc-placeholder">
      <div className="ds-field">
        <strong>提成规则编辑器</strong>
        <span className="ds-chip">{modeLabels[mode]}</span>
        {rule.status ? <StatusBadge status={rule.status} size="sm" /> : null}
      </div>
      <span>基数：{baseLabels[rule.base]}</span>
      <span>模式：{modelLabels[rule.model]}</span>
      {rule.rate !== undefined ? <PercentText value={rule.rate} /> : null}
      {rule.fixedFee !== undefined ? <MoneyText value={rule.fixedFee} /> : null}
      <DateText value={rule.effectiveFrom} />
    </section>
  );
}
