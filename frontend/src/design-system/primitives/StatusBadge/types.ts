import type { StatusSemantic } from '../../tokens';

export interface StatusBadgeProps {
  status: string | StatusSemantic;
  label?: string;
  size?: 'sm' | 'md';
  withIcon?: boolean;
  hint?: string;
  onClick?: () => void;
}
