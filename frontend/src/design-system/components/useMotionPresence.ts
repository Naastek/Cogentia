import { usePresence } from '../overlays/usePresence';

export function useMotionPresence(open: boolean) {
  const { mounted, state } = usePresence(open);
  const motionState = state === 'closing' ? 'closing' : state === null ? 'closed' : 'open';

  return { motionState, present: mounted };
}
