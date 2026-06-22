export type CommissionBase = 'net_sales' | 'gross_profit' | 'channel_profit';
export type CommissionModel = 'cps' | 'fixed_fee' | 'fixed_plus_cps' | 'tiered' | 'platform_managed' | 'sample_barter';

export interface CommissionRule {
  id?: string;
  versionNo?: string;
  base: CommissionBase;
  model: CommissionModel;
  fixedFee?: number;
  rate?: number;
  effectiveFrom: string;
  status?: string;
}

export interface CommissionRuleEditorProps {
  rule: CommissionRule;
  mode: 'create' | 'newVersion' | 'view';
  bases?: CommissionBase[];
  models?: CommissionModel[];
  onSaveVersion?: (rule: CommissionRule) => Promise<void>;
}
