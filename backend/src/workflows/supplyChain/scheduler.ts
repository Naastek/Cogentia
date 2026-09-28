import type { StagingDatabase } from '../../db/connection.js';
import { syncSupplyChain } from './service.js';

/** Persistent database lease serializes timer and manual sync across instances. */
export function startSupplyChainScheduler(db: StagingDatabase, key: Uint8Array) {
  let running = false;
  let stopped = false;
  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try { await syncSupplyChain(db, key, 'automatic-sync', undefined, true); }
    catch { /* The workflow persists safe failures; disabled or missing config is expected. */ }
    finally { running = false; }
  };
  const timer = setInterval(() => { void tick(); }, 60_000);
  timer.unref();
  void tick();
  return () => { stopped = true; clearInterval(timer); };
}
