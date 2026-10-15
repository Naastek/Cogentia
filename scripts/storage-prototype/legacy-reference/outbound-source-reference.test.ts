import { describe, expect, it, vi } from 'vitest';
import type { StagingDatabase } from '../../../backend/src/db/connection.js';
import { hydrateSourceReferences, rawSourceHash, referenceLineData } from './outboundSourceReferencePrototype.js';

const sourceValues = { 原订单: '0007', 空值: null, 数量: 0, 标记: false };
function line(warehouseId: string, batchId = 'batch-one', sourceIndex = 1) {
    return { warehouse_id: warehouseId, data_json: JSON.stringify(referenceLineData({ sourceValues }, batchId, sourceIndex)) };
}
function sourceDatabase(sources: Array<{ warehouse_id: string; batch_id: string; row_no: number; source_json: unknown }>) {
    // The SQL boundary has already rejected cross-warehouse keys. Its valid
    // results must not be reused by a different warehouse during hydration.
    const query = vi.fn(async () => ({ rows: sources }));
    return { db: { query } as unknown as StagingDatabase, query };
}
const validSource = {
    warehouse_id: 'warehouse-a', batch_id: 'batch-one', row_no: 1,
    source_json: JSON.stringify({ sourceValues })
};

describe('source reference hydration boundaries', () => {
    it('uses a versioned cell hash independent of insertion order and default locale', () => {
        const values = { z: false, ä: '', 原列: null, '10': 0, '2': '0002' };
        const reversed = Object.fromEntries(Object.entries(values).reverse());
        const collation = vi.spyOn(String.prototype, 'localeCompare').mockImplementation(() => {
            throw new Error('persistent hashes must not use locale collation');
        });
        try {
            expect(rawSourceHash(values)).toBe(rawSourceHash(reversed));
            expect(rawSourceHash({ a: null })).not.toBe(rawSourceHash({}));
            expect(rawSourceHash({ a: 0 })).not.toBe(rawSourceHash({ a: false }));
            expect(referenceLineData({ sourceValues }, 'batch-one', 1).sourceReference)
                .toMatchObject({ version: 1 });
        } finally { collation.mockRestore(); }
    });

    it.each([undefined, Number.NaN, Number.POSITIVE_INFINITY, {}, []])('rejects cells outside the persisted scalar protocol (%j)', (cell) => {
        expect(() => rawSourceHash({ field: cell })).toThrowError(/来源引用/);
    });

    it.each([
        { version: 99, batchId: 'batch-one', sourceIndex: 1 },
        { batchId: 'batch-one', sourceIndex: 1 },
        { version: 1, batchId: '', sourceIndex: 1 },
        { version: 1, batchId: 'batch-one', sourceIndex: 0 },
        { version: 1, batchId: 'batch-one', sourceIndex: 1.5 },
        { version: 1, batchId: 'batch-one', sourceIndex: 2_147_483_648 },
        JSON.stringify({ version: 1, batchId: 'batch-one', sourceIndex: 1 })
    ])('rejects an unsupported or malformed pointer before any query (%j)', async (sourceReference) => {
        const { db, query } = sourceDatabase([validSource]);
        const row = line('warehouse-a');
        row.data_json = JSON.stringify({ ...JSON.parse(row.data_json), sourceReference });
        await expect(hydrateSourceReferences(db, [row]))
            .rejects.toMatchObject({ statusCode: 409, code: 'OUTBOUND_SOURCE_REFERENCE_INVALID' });
        expect(query).not.toHaveBeenCalled();
    });

    it('does not reuse a valid warehouse result for another warehouse in the same chunk', async () => {
        const { db } = sourceDatabase([validSource]);
        await expect(hydrateSourceReferences(db, [line('warehouse-a'), line('warehouse-b')]))
            .rejects.toMatchObject({ statusCode: 409, code: 'OUTBOUND_SOURCE_REFERENCE_INVALID' });
    });

    it('keeps typed raw cells for valid references and leaves inline history intact', async () => {
        const { db, query } = sourceDatabase([validSource]);
        const inline = { warehouse_id: 'warehouse-a', data_json: JSON.stringify({ sourceValues: { 原订单: 'historical' } }) };
        const before = inline.data_json;
        const rows = [line('warehouse-a'), inline];
        await hydrateSourceReferences(db, rows);
        expect(JSON.parse(rows[0]!.data_json).sourceValues).toEqual(sourceValues);
        expect(inline.data_json).toBe(before);
        expect(query).toHaveBeenCalledTimes(1);
    });

    it.each(['missing', 'changed'] as const)('rejects %s source data without substituting empty values', async (failure) => {
        const { db } = sourceDatabase(failure === 'missing' ? [] : [{
            ...validSource, source_json: JSON.stringify({ sourceValues: { 原订单: 'changed' } })
        }]);
        await expect(hydrateSourceReferences(db, [line('warehouse-a')]))
            .rejects.toMatchObject({ statusCode: 409, code: 'OUTBOUND_SOURCE_REFERENCE_INVALID' });
    });

    it('distinguishes composite identities even when warehouse or batch IDs contain separators', async () => {
        const { db } = sourceDatabase([{
            ...validSource, warehouse_id: 'a:b', batch_id: 'c'
        }]);
        await expect(hydrateSourceReferences(db, [line('a:b', 'c'), line('a', 'b:c')]))
            .rejects.toMatchObject({ code: 'OUTBOUND_SOURCE_REFERENCE_INVALID' });
    });

    it('does not trust persisted inline cells to bypass a broken reference', async () => {
        const { db } = sourceDatabase([]);
        const row = line('warehouse-a');
        row.data_json = JSON.stringify({ ...JSON.parse(row.data_json), sourceValues });
        await expect(hydrateSourceReferences(db, [row]))
            .rejects.toMatchObject({ code: 'OUTBOUND_SOURCE_REFERENCE_INVALID' });
    });

    it('rejects string-encoded nested cells even when they decode to the expected object', async () => {
        const { db } = sourceDatabase([{
            ...validSource, source_json: JSON.stringify({ sourceValues: JSON.stringify(sourceValues) })
        }]);
        await expect(hydrateSourceReferences(db, [line('warehouse-a')]))
            .rejects.toMatchObject({ statusCode: 409, code: 'OUTBOUND_SOURCE_REFERENCE_INVALID' });
    });
});
