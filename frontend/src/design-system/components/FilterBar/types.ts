export interface FilterDef {
  key: string;
  label: string;
  type: 'select' | 'multiSelect' | 'dateRange' | 'month' | 'boolean' | 'search' | 'numberRange';
  options?: Array<{ label: string; value: string | number }>;
  placeholder?: string;
  /** `grow` lets a text-oriented filter take remaining row space; `hug` keeps compact controls natural. */
  width?: 'grow' | 'hug';
}

export interface SavedView {
  id: string;
  name: string;
  value: Record<string, unknown>;
}

export interface FilterBarProps {
  filters: FilterDef[];
  /** Secondary filters remain available without competing with the primary task controls. */
  advancedFilters?: FilterDef[];
  advancedLabel?: string;
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  mode?: 'instant' | 'apply';
  quickSearch?: boolean;
  savedViews?: SavedView[];
  onSaveView?: (name: string, value: Record<string, unknown>) => void;
  /** Keys whose input is intentionally held locally until the supplied action is used. */
  deferredKeys?: string[];
  /** Replaces the generic apply button for a deferred filter such as keyword search. */
  deferredAction?: { key: string; label: string };
  /** Optional content rendered in the filter card header, for scoped page actions. */
  actions?: ReactNode;
  /** Runs instead of the default clear-all behavior when a page has a required default filter. */
  onReset?: () => void;
  /** Only non-visible, applied filters should be summarized as chips. */
  summaryKeys?: string[];
  /** Allows a page to clear a summarized hidden filter without reopening its controls. */
  onSummaryKeyRemove?: (key: string) => void;
  className?: string;
}
import type { ReactNode } from 'react';
