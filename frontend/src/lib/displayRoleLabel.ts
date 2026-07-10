/**
 * Converts legacy persisted role labels to their current UI wording.
 * Keep this presentation-only so API payloads and role comparisons retain
 * the database value.
 */
export function displayRoleLabel(value: unknown): string {
  const label = String(value ?? '');
  return label === 'Supervisor' ? '主管' : label;
}
