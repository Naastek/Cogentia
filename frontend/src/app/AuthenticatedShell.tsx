import type { ReactNode } from 'react';
import type { CurrentUserDto } from '../api/types';

export interface AuthenticatedShellProps {
  children: ReactNode;
  dialogs?: ReactNode;
  user: CurrentUserDto;
}

export function AuthenticatedShell({ children, dialogs }: AuthenticatedShellProps) {
  return (
    <>
      {children}
      {dialogs}
    </>
  );
}
