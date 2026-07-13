import { useEffect, useState } from 'react';
import { MOTION_OVERLAY_MS } from '../overlays/motion';

const fallbackOverlayExitMs = MOTION_OVERLAY_MS;

function parseCssDurationMs(value: string) {
  const duration = value.trim();
  if (!duration) {
    return fallbackOverlayExitMs;
  }
  if (duration.endsWith('ms')) {
    return Number.parseFloat(duration);
  }
  if (duration.endsWith('s')) {
    return Number.parseFloat(duration) * 1000;
  }
  return fallbackOverlayExitMs;
}

function overlayExitDurationMs() {
  if (typeof window === 'undefined') {
    return fallbackOverlayExitMs;
  }
  const cssDuration = window.getComputedStyle(document.documentElement).getPropertyValue('--motion-duration-overlay');
  return parseCssDurationMs(cssDuration);
}

function prefersReducedMotion() {
  if (typeof document !== 'undefined' && document.documentElement.dataset.reduceMotion === 'true') {
    return true;
  }
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useMotionPresence(open: boolean) {
  const [present, setPresent] = useState(open);
  const [motionState, setMotionState] = useState<'closed' | 'closing' | 'open'>(open ? 'open' : 'closed');

  useEffect(() => {
    if (open) {
      setPresent(true);
      setMotionState('open');
      return undefined;
    }

    if (!present) {
      setMotionState('closed');
      return undefined;
    }

    setMotionState('closing');
    if (prefersReducedMotion()) {
      setPresent(false);
      setMotionState('closed');
      return undefined;
    }

    const timeout = window.setTimeout(() => {
      setPresent(false);
      setMotionState('closed');
    }, overlayExitDurationMs());

    return () => window.clearTimeout(timeout);
  }, [open, present]);

  return { motionState, present };
}
