export interface DiffRow {
  field: string;
  before: number | string | null;
  after: number | string | null;
  reason?: string;
  operator?: string;
}

export interface ChangeDiffPanelProps {
  rows: DiffRow[];
  valueType?: 'money' | 'quantity' | 'percent' | 'text';
  onlyChanged?: boolean;
  loading?: boolean;
  error?: { message: string } | null;
}
