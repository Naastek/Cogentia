export interface TabItem {
  key: string;
  label: string;
  count?: number;
  disabled?: boolean;
  disabledHint?: string;
}

export interface TabsProps {
  items: TabItem[];
  active: string;
  onChange: (key: string) => void;
  syncUrl?: boolean;
}
