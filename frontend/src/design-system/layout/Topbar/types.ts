export interface TopbarProps {
  monthClose?: { month: string; status: string };
  alerts?: { danger?: number; warning?: number };
  user?: { name: string; role: string };
  environment?: string;
  onJumpMonthClose?: () => void;
  onJumpAlerts?: () => void;
  onLogout?: () => void;
}
