import { useLayoutEffect, useState } from 'react';
import { MOTION_OVERLAY_MS } from './motion';
import { useReducedMotion } from './useReducedMotion';

export type PresenceState = 'opening' | 'open' | 'closing';

export type PresenceOptions = {
  enterDuration?: number;
  exitDuration?: number;
};

export function usePresence(present: boolean, options: PresenceOptions = {}) {
  const { enterDuration = MOTION_OVERLAY_MS, exitDuration = MOTION_OVERLAY_MS } = options;
  const prefersReducedMotion = useReducedMotion();
  const [mounted, setMounted] = useState(present);
  const [state, setState] = useState<PresenceState | null>(() => {
    if (!present) {
      return null;
    }
    return prefersReducedMotion ? 'open' : 'opening';
  });

  useLayoutEffect(() => {
    if (present) {
      setMounted(true);
      if (prefersReducedMotion) {
        setState('open');
        return undefined;
      }

      setState('opening');
      const timer = window.setTimeout(() => {
        setState('open');
      }, enterDuration);
      return () => window.clearTimeout(timer);
    }

    if (!mounted) {
      setState(null);
      return undefined;
    }

    if (prefersReducedMotion) {
      setState(null);
      setMounted(false);
      return undefined;
    }

    setState('closing');
    const timer = window.setTimeout(() => {
      setState(null);
      setMounted(false);
    }, exitDuration);
    return () => window.clearTimeout(timer);
  }, [enterDuration, exitDuration, mounted, prefersReducedMotion, present]);

  return { mounted, state };
}
