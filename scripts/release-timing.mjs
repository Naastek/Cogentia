import { writeSync } from 'node:fs';

const phases = new Set([
  'deploy-preflight', 'build', 'image-identity', 'pre-backup-check', 'postgres-initialize',
  'backup-verify', 'pre-deploy-check', 'deploy-backend', 'deploy-frontend', 'runtime-verify',
  'local-checks', 'checkout', 'environment-compose', 'container-state',
  'public-health', 'public-live', 'protected-api', 'public-page-assets'
]);

function emit(record) {
  // Never include commands, arguments, URLs, environment, response bodies or error text.
  try { writeSync(2, `[release-timing] ${JSON.stringify(record)}\n`); }
  catch { /* Observability must not change command success, failure or teardown. */ }
}

export function createReleaseTimer({ report = emit, wall = Date.now, monotonic = () => performance.now() } = {}) {
  const entries = [];
  function start(phase) {
    if (!phases.has(phase)) throw new Error('Unknown release timing phase.');
    const started = monotonic();
    const entry = { phase, startedAt: wall(), status: 'running' };
    entries.push(entry);
    let finished = false;
    return (status = 'passed') => {
      if (finished) return;
      finished = true;
      entry.status = status === 'passed' ? 'passed' : 'failed';
      entry.finishedAt = wall();
      entry.durationMs = Math.max(0, monotonic() - started);
      try { report({ ...entry }); } catch { /* The original result always wins. */ }
    };
  }
  function sync(phase, action) {
    const finish = start(phase);
    try { const result = action(); finish(); return result; }
    catch (error) { finish('failed'); throw error; }
  }
  async function async(phase, action) {
    const finish = start(phase);
    try { const result = await action(); finish(); return result; }
    catch (error) { finish('failed'); throw error; }
  }
  return { entries, start, sync, async };
}
