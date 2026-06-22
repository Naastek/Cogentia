export interface AttributionRow {
  userId: string;
  userName: string;
  role: string;
  ratio: number;
  amount?: number;
}

export interface AttributionEditorProps {
  totalAmount: number;
  attributions: AttributionRow[];
  eligibleUsers: Array<{ id: string; name: string; role: string }>;
  requireSumTo?: number;
  locked?: boolean;
  onChange: (rows: AttributionRow[]) => void;
}
