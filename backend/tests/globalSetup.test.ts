import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import setup from './globalSetup.js';

const harness = vi.hoisted(() => ({ start: vi.fn(), cleanup: vi.fn() }));
vi.mock('./helpers/postgresTestHarness.js', () => ({ createPostgresTestHarness: () => harness }));

describe('test cleanup process lifecycle', () => {
  let events: EventEmitter;
  const exited = new Error('simulated immediate process exit');
  beforeEach(() => {
    events = new EventEmitter();
    harness.start.mockReset().mockReturnValue('postgresql://test-only@127.0.0.1:54321/postgres');
    harness.cleanup.mockReset();
    vi.stubEnv('TEST_POSTGRES_ADMIN_URL', process.env.TEST_POSTGRES_ADMIN_URL);
    vi.stubEnv('DATABASE_URL', process.env.DATABASE_URL);
    vi.stubEnv('NODE_ENV', process.env.NODE_ENV);
    vi.spyOn(process, 'once').mockImplementation((event, listener) => { events.once(event, listener); return process; });
    vi.spyOn(process, 'prependOnceListener').mockImplementation((event, listener) => { events.prependOnceListener(event, listener); return process; });
    vi.spyOn(process, 'removeListener').mockImplementation((event, listener) => { events.removeListener(event, listener); return process; });
    vi.spyOn(process, 'listenerCount').mockImplementation(event => events.listenerCount(event));
    vi.spyOn(process, 'exit').mockImplementation(() => { throw exited; });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each(['exit', 'SIGINT', 'SIGTERM'] as const)('cleans before a pre-existing framework %s handler can exit', signal => {
    const order: string[] = [];
    events.once(signal, () => { order.push('framework'); process.exit(42); });
    harness.cleanup.mockImplementation(() => { order.push('cleanup'); });
    setup();
    expect(() => events.emit(signal)).toThrow(exited);
    expect(order).toEqual(['cleanup', 'framework']);
    expect(harness.cleanup).toHaveBeenCalledTimes(1);
  });

  it('unregisters its own hooks after ordinary teardown', () => {
    const frameworkHandler = vi.fn();
    events.once('exit', frameworkHandler);
    const teardown = setup();
    teardown();
    expect(harness.cleanup).toHaveBeenCalledTimes(1);
    expect(events.listeners('exit')).toEqual([frameworkHandler]);
    expect(events.listenerCount('SIGINT')).toBe(0);
    expect(events.listenerCount('SIGTERM')).toBe(0);
  });

  it('keeps the exit hook when startup cleanup fails, then retries on exit', () => {
    harness.start.mockImplementation(() => { throw new AggregateError([], 'Initial startup cleanup failed'); });
    harness.cleanup.mockImplementationOnce(() => { throw new Error('Docker temporarily unavailable'); });
    expect(() => setup()).toThrow('cleanup needs a retry');
    expect(events.listenerCount('exit')).toBe(1);
    events.emit('exit');
    expect(harness.cleanup).toHaveBeenCalledTimes(2);
    expect(events.listenerCount('exit')).toBe(0);
  });
});
