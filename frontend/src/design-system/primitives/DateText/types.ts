export interface DateTextProps {
  value?: string | null;
  format?: 'date' | 'datetime' | 'relative';
  range?: [string, string | null];
  timeZone?: string;
}
