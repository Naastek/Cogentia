import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StagingDatabase } from '../src/db/connection.js';
import { loadConfig } from '../src/config.js';
import { configureOutboundSourceWrites, outboundSourceReferenceWritesEnabled } from '../src/workflows/outboundSourceStoragePolicy.js';

describe('source storage writer activation', () => {
    afterEach(() => vi.unstubAllEnvs());
    it.each([undefined, '', 'false', '1', 'TRUE', ' true '])('retains inline writes for %j', value => {
        vi.stubEnv('NODE_ENV', 'test');
        vi.stubEnv('ENABLE_OUTBOUND_SOURCE_REFERENCES', value);
        expect(loadConfig().outboundSourceReferencesEnabled).toBe(false);
    });
    it('requires explicit true and binds it to one database independently of later environment changes', () => {
        vi.stubEnv('NODE_ENV', 'test');
        vi.stubEnv('ENABLE_OUTBOUND_SOURCE_REFERENCES', 'true');
        const enabled = loadConfig().outboundSourceReferencesEnabled;
        const first = {} as StagingDatabase, second = {} as StagingDatabase;
        expect(enabled).toBe(true);
        expect(outboundSourceReferenceWritesEnabled(first)).toBe(false);
        configureOutboundSourceWrites(first, enabled);
        vi.stubEnv('ENABLE_OUTBOUND_SOURCE_REFERENCES', 'false');
        expect(outboundSourceReferenceWritesEnabled(first)).toBe(true);
        expect(outboundSourceReferenceWritesEnabled(second)).toBe(false);
        configureOutboundSourceWrites(first, false);
        expect(outboundSourceReferenceWritesEnabled(first)).toBe(false);
    });
});
