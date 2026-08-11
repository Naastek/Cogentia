export interface FilterDef {
  key: string;
  label: string;
  type: 'select' | 'multiSelect' | 'dateRange' | 'month' | 'boolean' | 'search' | 'numberRange';
  options?: Array<{ label: string; value: string | number }>;
  placeholder?: string;
}

export interface SavedView {
  id: string;
  name: string;
  value: Record<string, unknown>;
}

export interface FilterBarProps {
  filters: FilterDef[];
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  mode?: 'instant' | 'apply';
  quickSearch?: boolean;
  savedViews?: SavedView[];
  onSaveView?: (name: string, value: Record<string, unknown>) => void;
}
