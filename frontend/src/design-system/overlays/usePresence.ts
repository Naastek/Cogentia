import { useLayoutEffect, useState } from 'react';
import { MOTION_PRESETS, type MotionPreset } from './motion';
import { useReducedMotion } from './useReducedMotion';

export type PresenceState = 'opening' | 'open' | 'closing';

export type PresenceOptions = {
  preset?: MotionPreset;
};

export function usePresence(present: boolean, options: PresenceOptions = {}) {
  const { preset = 'overlay' } = options;
  const durations = MOTION_PRESETS[preset];
  const enterDuration = durations.enter;
  const exitDuration = durations.exit;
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
