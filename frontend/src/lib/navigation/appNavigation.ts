import { beforeAppNavigationEvent, type PendingNavigation } from './useNavigationGuard';

const historyIndexKey = '__cogentiaHistoryIndex';
const historyScopeKey = '__cogentiaHistoryScope';

type NavigationWindow = Pick<Window, 'history' | 'location' | 'addEventListener' | 'removeEventListener' | 'dispatchEvent'>;

function historyIndex(state: unknown, scope?: string): number | undefined {
  if (!state || typeof state !== 'object') return undefined;
  if (scope && (state as Record<string, unknown>)[historyScopeKey] !== scope) return undefined;
  const index = (state as Record<string, unknown>)[historyIndexKey];
  return typeof index === 'number' && Number.isSafeInteger(index) ? index : undefined;
}

function historyScope(state: unknown): string | undefined {
  if (!state || typeof state !== 'object') return undefined;
  const scope = (state as Record<string, unknown>)[historyScopeKey];
  return typeof scope === 'string' ? scope : undefined;
}

function indexedState(state: unknown, index: number, scope: string) {
  return {
    ...(state && typeof state === 'object' ? state : state == null ? {} : { __cogentiaPreviousState: state }),
    [historyIndexKey]: index,
    [historyScopeKey]: scope
  };
}

/** Redirects replace the current entry while retaining its navigation position. */
export function replaceAppHistory(path: string, target: NavigationWindow = window) {
  const scope = historyScope(target.history.state) ?? crypto.randomUUID();
  target.history.replaceState(indexedState(target.history.state, historyIndex(target.history.state) ?? 0, scope), '', path);
}

/** Owns App-created entries; never creates a replacement entry to undo Back. */
export function installAppNavigation({ onNavigate, resolvePath, target = window }: {
  onNavigate: () => void;
  resolvePath: (href: string) => string;
  target?: NavigationWindow;
}) {
  let currentIndex = historyIndex(target.history.state) ?? 0;
  let currentScope = historyScope(target.history.state) ?? crypto.randomUUID();
  target.history.replaceState(indexedState(target.history.state, currentIndex, currentScope), '');
  let disposed = false;
  let pending: PendingNavigation | null = null;
  let restore: { index: number; afterRestore: () => void } | null = null;
  let approvedIndex: number | null = null;

  function requestNavigation(proceed: () => void, canCancel = true) {
    if (pending || disposed) return;
    const navigation: PendingNavigation = {
      canCancel,
      proceed: () => {
        if (pending !== navigation || disposed) return;
        pending = null;
        proceed();
      },
      cancel: () => {
        if (pending === navigation && canCancel) pending = null;
      }
    };
    pending = navigation;
    const allowed = target.dispatchEvent(new CustomEvent<PendingNavigation>(beforeAppNavigationEvent, { cancelable: true, detail: navigation }));
    if (allowed) navigation.proceed();
  }

  function syncPath() {
    const nextIndex = historyIndex(target.history.state, currentScope);
    if (restore) {
      if (nextIndex !== undefined && nextIndex !== restore.index) {
        // A second Back/Forward may arrive while the first restoration is pending.
        target.history.go(restore.index - nextIndex);
        return;
      }
      if (nextIndex === restore.index) {
        const afterRestore = restore.afterRestore;
        restore = null;
        afterRestore();
      }
      return;
    }
    if (nextIndex === approvedIndex) {
      approvedIndex = null;
      currentIndex = nextIndex;
      onNavigate();
      return;
    }
    if (nextIndex === undefined) {
      // Its direction is unknowable. Keep the current page/draft mounted until
      // explicitly accepted; do not guess history.go() or overwrite any entry.
      requestNavigation(() => {
        currentIndex = historyIndex(target.history.state) ?? 0;
        currentScope = historyScope(target.history.state) ?? crypto.randomUUID();
        target.history.replaceState(indexedState(target.history.state, currentIndex, currentScope), '');
        onNavigate();
      }, false);
      return;
    }
    if (nextIndex === currentIndex) {
      onNavigate();
      return;
    }
    const previousIndex = currentIndex;
    // Defer an approved replay until the original URL/entry is restored.
    // Unblocked traversal commits directly, avoiding an unnecessary bounce.
    const probe: PendingNavigation = {
      canCancel: true,
      proceed: () => undefined,
      cancel: () => undefined
    };
    // The real one-shot continuation is supplied before notifying a guard.
    let blocked = false;
    probe.proceed = () => {
      if (!blocked || disposed || pending !== probe) return;
      probe.proceed = () => undefined;
      probe.cancel = () => undefined;
      const replay = () => {
        if (disposed) return;
        pending = null;
        approvedIndex = nextIndex;
        target.history.go(nextIndex - previousIndex);
      };
      if (restore) restore.afterRestore = replay;
      else replay();
    };
    probe.cancel = () => {
      if (!blocked || disposed || pending !== probe) return;
      probe.proceed = () => undefined;
      probe.cancel = () => undefined;
      if (restore) restore.afterRestore = () => { pending = null; };
      else pending = null;
    };
    if (pending) {
      restore = { index: previousIndex, afterRestore: () => undefined };
      target.history.go(previousIndex - nextIndex);
      return;
    }
    const allowed = target.dispatchEvent(new CustomEvent<PendingNavigation>(beforeAppNavigationEvent, { cancelable: true, detail: probe }));
    if (allowed) {
      currentIndex = nextIndex;
      onNavigate();
    } else {
      blocked = true;
      pending = probe;
      restore = { index: previousIndex, afterRestore: () => undefined };
      target.history.go(previousIndex - nextIndex);
    }
  }

  function navigateWithinApp(event: Event) {
    if (restore || pending || approvedIndex !== null) return;
    const detail = (event as CustomEvent<{ href?: unknown; preserveReturnContext?: boolean }>).detail;
    const href = detail?.href;
    if (typeof href !== 'string' || !href.startsWith('/')) return;
    const nextPath = resolvePath(href);
    if (`${target.location.pathname}${target.location.search}${target.location.hash}` === nextPath) return;
    requestNavigation(() => {
      // URL-state filters may replace state without our marker. Restore the
      // remembered position before leaving so Back can still find this entry.
      target.history.replaceState(indexedState(target.history.state, currentIndex, currentScope), '');
      currentIndex += 1;
      target.history.pushState(indexedState({ __cogentiaReturnPath: `${target.location.pathname}${target.location.search}${target.location.hash}`, ...(detail?.preserveReturnContext === true ? { __cogentiaReturnContext: true } : {}) }, currentIndex, currentScope), '', nextPath);
      onNavigate();
    });
  }

  target.addEventListener('popstate', syncPath);
  target.addEventListener('rbos:navigate', navigateWithinApp);
  return () => {
    disposed = true;
    pending = null;
    target.removeEventListener('popstate', syncPath);
    target.removeEventListener('rbos:navigate', navigateWithinApp);
  };
}
