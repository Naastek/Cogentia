import type { StagingDatabase } from '../../db/connection.js';
import { syncAssessments } from './service.js';

/** Database leases serialize both timer and manual jobs across backend instances. */
export function startAssessmentScheduler(db: StagingDatabase, key: Uint8Array) {
  let running = false;
  let stopped = false;
  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try { await syncAssessments(db, key, 'automatic-sync', undefined, true); }
    catch { /* The workflow persists a safe failure; missing/disabled config is expected. */ }
    finally { running = false; }
  };
  const timer = setInterval(() => { void tick(); }, 60_000);
  timer.unref();
  void tick();
  return () => { stopped = true; clearInterval(timer); };
}
