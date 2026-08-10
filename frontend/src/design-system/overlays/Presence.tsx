import type { ReactNode } from 'react';
import { usePresence, type PresenceOptions, type PresenceState } from './usePresence';

type PresenceProps = PresenceOptions & {
  present: boolean;
  children: (state: PresenceState) => ReactNode;
};

export function Presence({ present, children, preset }: PresenceProps) {
  const { mounted, state } = usePresence(present, { preset });

  if (!mounted || state === null) {
    return null;
  }

  return <>{children(state)}</>;
}
