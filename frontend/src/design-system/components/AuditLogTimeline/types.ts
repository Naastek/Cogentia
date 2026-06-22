export interface AuditEntry {
  id: string;
  at: string;
  operator: string;
  role?: string;
  action: string;
  target?: string;
  change?: { before?: unknown; after?: unknown };
  source?: 'page' | 'api' | 'import';
}

export interface AuditLogTimelineProps {
  entries: AuditEntry[];
  loading?: boolean;
  error?: { message: string } | null;
  onLoadMore?: () => void;
  hasMore?: boolean;
}
