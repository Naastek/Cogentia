export interface QuantityTextProps {
  value: number | null | undefined;
  unit?: string;
  signed?: boolean;
  maximumFractionDigits?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  warn?: boolean;
  sensitive?: boolean;
}
