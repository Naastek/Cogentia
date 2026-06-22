export interface MoneyTextProps {
  value: number | null | undefined;
  currency?: 'CNY' | 'USD';
  precision?: 0 | 2;
  colored?: boolean;
  sensitive?: boolean;
  abbreviate?: boolean;
}
