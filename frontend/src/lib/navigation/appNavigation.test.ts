import { describe, expect, it, vi } from 'vitest';
import { installAppNavigation, replaceAppHistory } from './appNavigation';
import { beforeAppNavigationEvent, type PendingNavigation } from './useNavigationGuard';

function browserHistory() {
  const events = new EventTarget();
  const entries: Array<{ url: string; state: unknown }> = [{ url: '/initial', state: { unrelated: 'preserved' } }];
  const traversals: number[] = [];
  let cursor = 0;
  const location = new URL('https://example.test/initial');
  const syncLocation = () => { location.href = `https://example.test${entries[cursor].url}`; };
  const history = {
    get state() { return entries[cursor].state; },
    get length() { return entries.length; },
    replaceState(state: unknown, _title: string, url?: string | URL | null) {
      entries[cursor] = { state, url: url == null ? entries[cursor].url : String(url) };
      syncLocation();
    },
    pushState(state: unknown, _title: string, url?: string | URL | null) {
      entries.splice(cursor + 1);
      entries.push({ state, url: String(url) });
      cursor += 1;
      syncLocation();
    },
    go(delta = 0) { traversals.push(delta); }
  };
  const target = {
    history: history as History,
    location: location as unknown as Location,
    addEventListener: events.addEventListener.bind(events) as Window['addEventListener'],
    removeEventListener: events.removeEventListener.bind(events) as Window['removeEventListener'],
    dispatchEvent: events.dispatchEvent.bind(events)
  };
  const onNavigate = vi.fn();
  const cleanup = installAppNavigation({ target, onNavigate, resolvePath: (href) => `/app${href}` });
  const navigate = (href: unknown) => events.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }));
  const flushTraversal = () => {
    const delta = traversals.shift();
    if (delta === undefined) throw new Error('No pending traversal');
    const destination = cursor + delta;
    if (destination < 0 || destination >= entries.length) return;
    cursor = destination;
    syncLocation();
    events.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  };
  let pending: PendingNavigation | undefined;
  const guard = (event: Event) => {
    event.preventDefault();
    pending = (event as CustomEvent<PendingNavigation>).detail;
  };
  return {
    target, entries, history, location, onNavigate, cleanup, navigate, flushTraversal, traversals,
    block: () => events.addEventListener(beforeAppNavigationEvent, guard),
    get pending() { return pending!; },
    get cursor() { return cursor; }
  };
}

describe('App navigation guard', () => {
  it('preserves explicit repair context only for the requested navigation', () => {
    const browser = browserHistory();
    browser.target.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/sales/shops', preserveReturnContext: true } }));
    expect(browser.history.state).toMatchObject({ __cogentiaReturnPath: '/initial', __cogentiaReturnContext: true });
    browser.navigate('/workbench');
    expect(browser.history.state).not.toHaveProperty('__cogentiaReturnContext');
    browser.cleanup();
  });

  it('cancels sidebar navigation without changing history and proceeds only once', () => {
    const browser = browserHistory();
    browser.block();
    browser.navigate('/roles');
    expect(browser.location.pathname).toBe('/initial');
    expect(browser.onNavigate).not.toHaveBeenCalled();
    browser.pending.cancel();
    browser.pending.proceed();
    expect(browser.entries).toHaveLength(1);
    browser.navigate('/roles?draft=1#permissions');
    const continuation = browser.pending.proceed;
    continuation(); continuation();
    expect(browser.location.pathname + browser.location.search + browser.location.hash).toBe('/app/roles?draft=1#permissions');
    expect(browser.entries).toHaveLength(2);
    expect(browser.onNavigate).toHaveBeenCalledTimes(1);
  });

  it('restores a blocked Back and cancellation preserves all entries and the draft view', () => {
    const browser = browserHistory();
    browser.navigate('/users'); browser.navigate('/roles');
    const snapshot = structuredClone(browser.entries);
    browser.onNavigate.mockClear(); browser.block();
    browser.history.go(-1); browser.flushTraversal();
    expect(browser.onNavigate).not.toHaveBeenCalled();
    browser.flushTraversal();
    expect(browser.location.pathname).toBe('/app/roles');
    browser.pending.cancel();
    expect(browser.entries).toEqual(snapshot);
    expect(browser.cursor).toBe(2);
    expect(browser.onNavigate).not.toHaveBeenCalled();
  });

  it('replays approved multi-entry Back and Forward without appending or replacing history', () => {
    const browser = browserHistory();
    browser.navigate('/users'); browser.navigate('/roles');
    const snapshot = structuredClone(browser.entries);
    browser.block(); browser.onNavigate.mockClear();
    browser.history.go(-2); browser.flushTraversal(); browser.flushTraversal();
    browser.pending.proceed(); browser.flushTraversal();
    expect(browser.cursor).toBe(0);
    expect(browser.onNavigate).toHaveBeenCalledTimes(1);
    browser.history.go(2); browser.flushTraversal(); browser.flushTraversal();
    browser.pending.proceed(); browser.flushTraversal();
    expect(browser.cursor).toBe(2);
    expect(browser.entries).toEqual(snapshot);
    expect(browser.onNavigate).toHaveBeenCalledTimes(2);
  });

  it('waits for the original entry before replaying an early confirmation', () => {
    const browser = browserHistory();
    browser.navigate('/roles'); browser.block(); browser.onNavigate.mockClear();
    browser.history.go(-1); browser.flushTraversal();
    browser.pending.proceed();
    expect(browser.traversals).toEqual([1]);
    browser.flushTraversal();
    expect(browser.traversals).toEqual([-1]);
    browser.flushTraversal();
    expect(browser.cursor).toBe(0);
    expect(browser.onNavigate).toHaveBeenCalledTimes(1);
  });

  it('keeps the original pending decision when Back is pressed again', () => {
    const browser = browserHistory();
    browser.navigate('/users'); browser.navigate('/roles'); browser.block();
    browser.history.go(-1); browser.flushTraversal(); browser.flushTraversal();
    const pending = browser.pending;
    browser.history.go(-1); browser.flushTraversal(); browser.flushTraversal();
    expect(browser.pending).toBe(pending);
    expect(browser.location.pathname).toBe('/app/roles');
    pending.proceed(); browser.flushTraversal();
    expect(browser.location.pathname).toBe('/app/users');
  });

  it('retains the mounted draft for an unknown entry without guessing a traversal direction', () => {
    const browser = browserHistory();
    browser.history.replaceState({ legacy: 'retained' }, '', '/legacy');
    browser.history.pushState({}, '', '/roles');
    browser.cleanup();
    const cleanup = installAppNavigation({ target: browser.target, onNavigate: browser.onNavigate, resolvePath: (path) => path });
    browser.block();
    browser.history.go(-1); browser.flushTraversal();
    expect(browser.pending.canCancel).toBe(false);
    expect(browser.onNavigate).not.toHaveBeenCalled();
    expect(browser.traversals).toEqual([]);
    expect(browser.history.state).toEqual({ legacy: 'retained' });
    browser.pending.proceed();
    expect(browser.onNavigate).toHaveBeenCalledTimes(1);
    expect(browser.entries).toHaveLength(2);
    expect(browser.history.state).toMatchObject({ legacy: 'retained' });
    cleanup();
  });

  it('restores markers erased by URL filters before leaving that page', () => {
    const browser = browserHistory();
    browser.navigate('/products');
    browser.history.replaceState({ filterState: 'kept' }, '', '/app/products?q=test');
    browser.navigate('/roles'); browser.block();
    browser.history.go(-1); browser.flushTraversal(); browser.flushTraversal();
    expect(browser.pending.canCancel).toBe(true);
    browser.pending.proceed(); browser.flushTraversal();
    expect(browser.location.pathname + browser.location.search).toBe('/app/products?q=test');
    expect(browser.history.state).toMatchObject({ filterState: 'kept' });
  });

  it('preserves unrelated state and position through App session redirects', () => {
    const browser = browserHistory();
    const originalState = browser.history.state;
    replaceAppHistory('/landing', browser.target);
    expect(browser.history.state).toEqual(originalState);
    expect(browser.history.state).toMatchObject({ unrelated: 'preserved' });
    browser.navigate('/roles'); browser.block();
    browser.history.go(-1); browser.flushTraversal(); browser.flushTraversal();
    browser.pending.proceed(); browser.flushTraversal();
    expect(browser.location.pathname).toBe('/landing');
  });

  it('does not guard or mutate unsupported navigation hrefs', () => {
    const browser = browserHistory(); browser.block();
    browser.navigate('https://elsewhere.test'); browser.navigate(null); browser.navigate(42);
    expect(browser.pending).toBeUndefined();
    expect(browser.entries).toHaveLength(1);
  });

  it('invalidates continuations and removes navigation handlers on cleanup', () => {
    const browser = browserHistory(); browser.block(); browser.navigate('/roles');
    browser.cleanup(); browser.pending.proceed(); browser.navigate('/users');
    expect(browser.entries).toHaveLength(1);
    expect(browser.onNavigate).not.toHaveBeenCalled();
  });

  it('allows normal traversal without a guard or a restoration bounce', () => {
    const browser = browserHistory(); browser.navigate('/roles'); browser.onNavigate.mockClear();
    browser.history.go(-1); browser.flushTraversal();
    expect(browser.location.pathname).toBe('/initial');
    expect(browser.traversals).toEqual([]);
    expect(browser.onNavigate).toHaveBeenCalledTimes(1);
  });
});
