import rawTokens from './tokens.json';

export type StatusSemantic =
  | 'active'
  | 'success'
  | 'pending'
  | 'warning'
  | 'danger'
  | 'locked'
  | 'disabled'
  | 'archived';

export type TableDensity = 'comfortable' | 'standard' | 'compact';

export const tokens = rawTokens;

export const statusSemantics: StatusSemantic[] = [
  'active',
  'success',
  'pending',
  'warning',
  'danger',
  'locked',
  'disabled',
  'archived'
];

export type DesignTokens = typeof tokens;
