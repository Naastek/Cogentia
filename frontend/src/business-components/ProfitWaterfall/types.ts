export interface WaterfallStep {
  key: string;
  label: string;
  type: 'total' | 'decrease' | 'increase' | 'subtotal';
  value: number;
}

export interface ProfitWaterfallProps {
  steps: WaterfallStep[];
  baseForPercent?: 'revenue';
  mode?: 'amount' | 'percent';
  caliperNote?: string;
  loading?: boolean;
  /** A user-safe message normalized by the application layer. */
  error?: string | null;
  sensitive?: boolean;
  onStepClick?: (step: WaterfallStep) => void;
}
