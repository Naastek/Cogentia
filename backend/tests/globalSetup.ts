import { createPostgresTestHarness } from './helpers/postgresTestHarness.js';
import { measureTestPhaseSync } from './helpers/testTiming.js';

export default function setup() {
  const harness = createPostgresTestHarness();
  function removeHooks() {
    process.removeListener('exit', onExit);
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onTerminate);
  }
  const removeHarness = () => {
    measureTestPhaseSync('test-container.cleanup', () => harness.cleanup());
    removeHooks();
  };
  function onExit() {
    try {
      removeHarness();
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'Test PostgreSQL cleanup failed.');
      process.exitCode = 1;
    }
  }
  function onInterrupt() {
    onExit();
    if (process.listenerCount('SIGINT') === 0) process.exit(130);
  }
  function onTerminate() {
    onExit();
    if (process.listenerCount('SIGTERM') === 0) process.exit(143);
  }
  // Vitest installs exit/signal handlers before global setup and may exit from
  // them immediately. Clean our resources first, then let its handlers continue.
  process.prependOnceListener('exit', onExit);
  process.prependOnceListener('SIGINT', onInterrupt);
  process.prependOnceListener('SIGTERM', onTerminate);
  process.env.NODE_ENV = 'test';
  try {
    process.env.TEST_POSTGRES_ADMIN_URL = measureTestPhaseSync('test-container.start', () => harness.start());
    process.env.DATABASE_URL = process.env.TEST_POSTGRES_ADMIN_URL;
  } catch (error) {
    try {
      removeHarness();
    } catch (cleanupError) {
      // Keep the exit hook for a final retry and make any residual resources explicit.
      throw new AggregateError([error, cleanupError], 'Test PostgreSQL setup failed and cleanup needs a retry.');
    }
    if (error instanceof AggregateError) throw new Error('Test PostgreSQL setup failed; cleanup succeeded on retry.', { cause: error });
    throw error;
  }

  return removeHarness;
}
