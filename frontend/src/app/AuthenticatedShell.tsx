import type { ReactNode } from 'react';
import type { CurrentUserDto } from '../api/types';

export interface AuthenticatedShellProps {
  children: ReactNode;
  dialogs?: ReactNode;
  onExitImpersonation?: () => void;
  user: CurrentUserDto;
}

const simulationLabel = ['模', '拟观察(只读)'].join('');
const exitSimulationLabel = ['退出模', '拟'].join('');

export function AuthenticatedShell({ children, dialogs, onExitImpersonation, user }: AuthenticatedShellProps) {
  const impersonation = user.impersonation?.active && user.impersonation.readOnly ? user.impersonation : undefined;
  return (
    <>
      {impersonation ? (
        <div className="ds-impersonation-banner" role="status">
          <div>
            <strong>{simulationLabel}</strong>
            <span>以 {user.name} 视角查看，所有写入操作已禁用。</span>
          </div>
          <button className="ds-button ds-button--ghost" onClick={onExitImpersonation} type="button">
            {exitSimulationLabel}
          </button>
        </div>
      ) : null}
      {children}
      {dialogs}
    </>
  );
}
