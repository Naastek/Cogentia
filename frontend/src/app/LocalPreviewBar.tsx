import type { ReactNode } from 'react';
import { Button, Select } from '@ds';
import type { LocalPreviewAccount } from './localPreview';
import './LocalPreviewBar.css';

export function LocalPreviewBar({ accounts, currentAccountId, currentRole, loading, error, onSwitch, onLoginPage }: {
  accounts: LocalPreviewAccount[]; currentAccountId?: string; currentRole: string;
  loading: boolean; error?: string; onSwitch: (id: string) => void; onLoginPage: () => void;
}) {
  return (
    <section aria-label="本地验收角色切换" className="local-preview-bar">
      <strong>本地验收</strong>
      <span>当前角色：{currentRole}</span>
      <Select ariaLabel="验收角色" disabled={loading} loading={loading}
        options={[{ value: '', label: '选择验收角色', disabled: true }, ...accounts.map(({ id, label }) => ({ value: id, label }))]}
        value={currentAccountId ?? ''} onValueChange={onSwitch} />
      <Button disabled={loading} onClick={onLoginPage} variant="ghost">测试登录页</Button>
      {error ? <span role="alert">{error}</span> : null}
    </section>
  );
}

export function LocalPreviewFrame({ toolbar, children }: { toolbar?: ReactNode; children: ReactNode }) {
  if (!toolbar) return <>{children}</>;
  return <div className="local-preview-layout">{toolbar}<div className="local-preview-layout__page">{children}</div></div>;
}
