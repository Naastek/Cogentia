import type { StagingDatabase } from '../db/connection.js';

// Freeze the explicit writer decision at app startup. Unconfigured direct
// workflow callers retain the historical inline representation.
const referenceWriters = new WeakMap<StagingDatabase, boolean>();
export function configureOutboundSourceWrites(db: StagingDatabase, enabled: boolean): void {
    referenceWriters.set(db, enabled === true);
}
export function outboundSourceReferenceWritesEnabled(db: StagingDatabase): boolean {
    return referenceWriters.get(db) === true;
}
