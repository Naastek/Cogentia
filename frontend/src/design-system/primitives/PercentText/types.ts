export interface PercentTextProps {
  value: number | null | undefined;
  precision?: number;
  kind?: 'ratio' | 'trend';
  direction?: 'up' | 'down' | 'flat';
  sensitive?: boolean;
}
