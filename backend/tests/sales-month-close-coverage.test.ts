import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { getSalesMonthClosePreflight } from '../src/workflows/salesAttribution.js';
import { confirmOutboundCoverage, getOutboundCoverageDay, saveOutboundCoveragePlan } from '../src/workflows/outboundCoverage.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

describe('month-close coverage preflight', () => {
    const databases: StagingDatabase[] = [];
    afterEach(async () => {
        for (const db of databases.splice(0)) await db.close();
    });
    async function setup() {
        const app = await createApp({ databaseUrl: await testDatabaseUrl() });
        const db = app.locals.stagingDatabase as StagingDatabase;
        databases.push(db);
        await db.database.prepare("INSERT INTO warehouses(id,name,status,data_json) VALUES ('COV-WH','覆盖测试仓','启用','{}')").run();
        await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
            (id,warehouse_id,source_filename,template_type,status,row_count,validation_json,data_json,settlement_month)
            VALUES ('COV-BATCH','COV-WH','synthetic.xlsx','test','confirmed',0,'{}','{}','2024-02')`).run();
        return db;
    }
    it('returns explicit unverified coverage without crashing or changing import blockers', async () => {
        const db = await setup();
        await db.database.prepare(`INSERT INTO month_close_batches (id,settlement_month,locked,status,diff_json,data_json)
            VALUES ('COV-HIST','2024-02',1,'locked','{}','{}')`).run();
        const result = await getSalesMonthClosePreflight(db, '2024-02');
        expect(result).toMatchObject({
            locked: true, canClose: true, blockers: [],
            coverage: { verified: false, status: 'unverified_expected_coverage' }
        });
        expect(result.coverage.reasonCodes.length).toBeGreaterThan(0);
        expect(result.warnings).toEqual([expect.stringContaining('覆盖尚未核验')]);
        expect(result.warnings[0]).toContain('不代表本月出库数据齐全');
        const emptyMonth = await getSalesMonthClosePreflight(db, '2024-03');
        expect(emptyMonth.canClose).toBe(false);
        expect(emptyMonth.blockers).toContain('本月还没有已确认的销售数据导入');
        expect(emptyMonth.coverage.verified).toBe(false);
    });
    it('includes leap day and clears warnings only when the whole calendar month is verified', async () => {
        const db = await setup();
        async function verifyDay(day: number) {
            const date = `2024-02-${String(day).padStart(2, '0')}`;
            await saveOutboundCoveragePlan(db, date, {
                expectedVersion: 0, warehouseIds: ['COV-WH'], timeZone: 'UTC',
                cutoffLocal: '2024-03-01T09:00', scopeConfirmed: true
            }, 'coverage-test');
            const coverage = await getOutboundCoverageDay(db, date);
            await confirmOutboundCoverage(db, date, {
                expectedVersion: coverage.version, warehouseId: 'COV-WH',
                sourceToken: coverage.expected[0]!.sourceToken, outcome: 'zero', confirmed: true
            }, 'coverage-test');
        }
        for (let day = 1; day <= 28; day++) await verifyDay(day);
        expect((await getSalesMonthClosePreflight(db, '2024-02')).coverage.verified).toBe(false);
        await verifyDay(29);
        expect(await getSalesMonthClosePreflight(db, '2024-02')).toMatchObject({
            canClose: true, warnings: [],
            coverage: { verified: true, status: 'verified_expected_coverage', reasonCodes: [] }
        });
    });
});
