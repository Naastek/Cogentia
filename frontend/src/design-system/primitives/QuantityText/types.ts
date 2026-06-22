export interface QuantityTextProps {
  value: number | null | undefined;
  unit?: string;
  signed?: boolean;
  warn?: boolean;
  sensitive?: boolean;
}
