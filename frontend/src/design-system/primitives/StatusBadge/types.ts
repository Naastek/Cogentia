import type { StatusSemantic } from '../../tokens';
import type { StatusPresentation } from './presentation';

export interface StatusBadgeProps {
  status: string | StatusSemantic;
  label?: string;
  size?: 'sm' | 'md';
  /** Defaults to inline in DataTable cells and soft in standalone content. */
  presentation?: StatusPresentation;
  withIcon?: boolean;
  hint?: string;
  onClick?: () => void;
}
