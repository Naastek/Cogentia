import type { ReactNode } from 'react';
import { usePresence, type PresenceOptions, type PresenceState } from './usePresence';

type PresenceProps = PresenceOptions & {
  present: boolean;
  children: (state: PresenceState) => ReactNode;
};

export function Presence({ present, children, enterDuration, exitDuration }: PresenceProps) {
  const { mounted, state } = usePresence(present, { enterDuration, exitDuration });

  if (!mounted || state === null) {
    return null;
  }

  return <>{children(state)}</>;
}
