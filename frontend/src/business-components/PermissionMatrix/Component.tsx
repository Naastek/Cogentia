import { Button, Select } from '@ds';
import type { AccessLevel, PermissionMatrixProps } from './types';

const accessLevelLabels: Record<AccessLevel, string> = {
  none: '无权限',
  read: '只读',
  manage: '可操作'
};

export function PermissionMatrix({ capabilities, profile, readonly = false, loading = false, onChange }: PermissionMatrixProps) {
  const groups = Array.from(
    capabilities.reduce((result, capability) => {
      const current = result.get(capability.group) ?? [];
      current.push(capability);
      result.set(capability.group, current);
      return result;
    }, new Map<string, typeof capabilities>())
  );

  return (
    <div className="bc-permission-matrix">
      {groups.map(([group, rows]) => (
        <section className="bc-permission-matrix__group" key={group}>
          <h3>{group}</h3>
          <div className="bc-permission-matrix__rows">
            {rows.map((capability) => (
              <div className="bc-permission-matrix__row" key={capability.id}>
                <div className="bc-permission-matrix__summary">
                  <strong>{capability.label}</strong>
                  <span>{capability.description}</span>
                  {capability.id === 'reconciliation' && (
                    <Button disabled={readonly || loading} onClick={() => capabilities.filter((row) => row.id.startsWith('reconciliation')).forEach((row) => {
                      onChange?.(row.id, row.levels.includes('manage') ? 'manage' : 'read');
                    })} variant="secondary">本页全部权限</Button>
                  )}
                </div>
                <Select
                  ariaLabel={`${capability.label}权限`}
                  disabled={readonly}
                  loading={loading}
                  onValueChange={(value) => onChange?.(capability.id, value as AccessLevel)}
                  options={capability.levels.map((level) => ({ label: accessLevelLabels[level], value: level }))}
                  value={profile[capability.id] ?? 'none'}
                />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
