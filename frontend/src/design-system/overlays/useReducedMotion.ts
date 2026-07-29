import { useEffect, useState } from 'react';

function readReducedMotionPreference() {
  const accountPreference = typeof document !== 'undefined' && document.documentElement.dataset.reduceMotion === 'true';
  const systemPreference = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;

  return accountPreference || systemPreference;
}

export function useReducedMotion() {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(readReducedMotionPreference);

  useEffect(() => {
    const update = () => {
      setPrefersReducedMotion(readReducedMotionPreference());
    };

    update();

    const mediaQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    const observer = typeof MutationObserver !== 'undefined' && root
      ? new MutationObserver(update)
      : null;

    if (observer && root) {
      observer.observe(root, { attributes: true, attributeFilter: ['data-reduce-motion'] });
    }

    if (!mediaQuery) {
      return () => observer?.disconnect();
    }

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', update);
      return () => {
        mediaQuery.removeEventListener('change', update);
        observer?.disconnect();
      };
    }

    mediaQuery.addListener(update);
    return () => {
      mediaQuery.removeListener(update);
      observer?.disconnect();
    };
  }, []);

  return prefersReducedMotion;
}
