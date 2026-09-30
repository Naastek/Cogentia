export interface MoneyTextProps {
  value: number | string | null | undefined;
  currency?: 'CNY' | 'USD';
  precision?: 0 | 2;
  /** Optional business precision; omits insignificant trailing zeroes. */
  maximumFractionDigits?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  signed?: boolean;
  colored?: boolean;
  sensitive?: boolean;
  abbreviate?: boolean;
}
