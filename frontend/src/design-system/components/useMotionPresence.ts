import { usePresence } from '../overlays/usePresence';

export function useMotionPresence(open: boolean) {
  const { mounted, state } = usePresence(open, { preset: 'overlay' });
  const motionState = state === 'closing' ? 'closing' : state === null ? 'closed' : 'open';

  return { motionState, present: mounted };
}
