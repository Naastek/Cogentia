import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase, type StagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  OUTBOUND_SOURCE_FILE_MAX_BYTES,
  appendOutboundSourceFileAttempt,
  archiveOutboundSourceFile,
  completeOutboundSourceFileAttempt,
  getOutboundSourceFileContent,
  listOutboundSourceFiles,
  restartOutboundSourceFileAttempt
} from '../src/workflows/outboundSourceFiles.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const databases: StagingDatabase[] = [];
const operator = { id: 'U-SOURCE-TEST', name: '源文件测试员' };

afterEach(async () => {
  await Promise.all(databases.splice(0).map((database) => database.close()));
});

async function databaseForTest() {
  const database = openStagingDatabase(await testDatabaseUrl(join(tmpdir(), `cogentia-outbound-source-${randomUUID()}.sqlite`)));
  await runMigrations(database);
  await database.query(`INSERT INTO warehouses (id, name, status, data_json)
    VALUES ('WH-SOURCE', '源文件测试仓', '启用', '{}'), ('WH-OTHER', '其他仓', '启用', '{}')`);
  databases.push(database);
  return database;
}

async function insertBatch(database: StagingDatabase, input: {
  id: string;
  warehouseId?: string;
  sourceFileId?: string;
  status?: string;
}) {
  await database.query(`INSERT INTO warehouse_outbound_import_batches
    (id, warehouse_id, source_file_id, source_filename, template_type, status, row_count, validation_json, data_json)
    VALUES ($1, $2, $3, '源文件.xlsx', 'runjia', $4, 0, '[]', '{}')`, [
    input.id,
    input.warehouseId ?? 'WH-SOURCE',
    input.sourceFileId ?? null,
    input.status ?? 'previewed'
  ]);
}

describe('outbound source file archive', () => {
  it('keeps one current original per warehouse without removing metadata, attempts, parsed rows or confirmed facts', async () => {
    const database = await databaseForTest();
    const content = Buffer.from('original outbound workbook bytes');
    const first = await archiveOutboundSourceFile(database, {
      content,
      sourceFilename: '同名出库.xlsx',
      warehouseId: 'WH-SOURCE',
      operator
    });
    await insertBatch(database, { id: 'BATCH-PENDING-SOURCE', sourceFileId: first.sourceFileId, status: 'previewed' });
    await insertBatch(database, { id: 'BATCH-CONFIRMED-SOURCE', sourceFileId: first.sourceFileId, status: 'confirmed' });
    await database.query(`INSERT INTO warehouse_outbound_import_rows
      (batch_id, row_no, source_json, matched_json) VALUES ('BATCH-PENDING-SOURCE', 1, '{"skuCode":"SKU-1"}', NULL)`);
    await database.query(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, quantity, outbound_date, status, data_json)
      VALUES ('LINE-CONFIRMED-SOURCE', 'BATCH-CONFIRMED-SOURCE', 'WH-SOURCE', 2, '2026-08-05', 'active', '{}')`);
    await appendOutboundSourceFileAttempt(database, first.sourceFileId, {
      stage: 'preview', status: 'succeeded', operator, batchId: 'BATCH-PENDING-SOURCE'
    });
    const second = await archiveOutboundSourceFile(database, {
      content: Buffer.from('new outbound workbook bytes'),
      sourceFilename: '同名出库.xlsx',
      warehouseId: 'WH-SOURCE',
      operator
    });
    await expect(runMigrations(database)).resolves.toBeUndefined();

    expect(first.sourceFileId).not.toBe(second.sourceFileId);
    expect(first).toMatchObject({
      sourceFilename: '同名出库.xlsx',
      warehouseId: 'WH-SOURCE',
      uploadedBy: operator.name,
      byteSize: content.length,
      sha256: createHash('sha256').update(content).digest('hex'),
      contentAvailable: true
    });
    const page = await listOutboundSourceFiles(database, { page: 1, pageSize: 1 });
    expect(page).toMatchObject({ page: 1, pageSize: 1, total: 1, totalPages: 1 });
    expect(page.files).toHaveLength(1);
    expect(page.files[0]).toMatchObject({ sourceFileId: second.sourceFileId, contentAvailable: true });
    expect(Object.keys(page.files[0]!)).toEqual(expect.arrayContaining([
      'sourceFileId', 'sourceFilename', 'warehouseId', 'byteSize', 'sha256', 'uploadedBy', 'createdAt', 'contentAvailable'
    ]));
    expect(JSON.stringify(page)).not.toContain('original outbound workbook bytes');
    await expect(getOutboundSourceFileContent(database, first.sourceFileId)).rejects.toMatchObject({
      status: 410,
      code: 'OUTBOUND_SOURCE_FILE_CONTENT_RETIRED'
    });
    expect((await getOutboundSourceFileContent(database, second.sourceFileId))?.content).toEqual(Buffer.from('new outbound workbook bytes'));
    const history = await listOutboundSourceFiles(database, { includeRetired: true });
    expect(history).toMatchObject({ total: 2, totalPages: 1 });
    expect(history.files.find((file) => file.sourceFileId === first.sourceFileId)).toMatchObject({
      contentAvailable: false,
      byteSize: content.length,
      sha256: createHash('sha256').update(content).digest('hex')
    });
    expect(await database.query("SELECT batch_id, row_no, source_json FROM warehouse_outbound_import_rows WHERE batch_id = 'BATCH-PENDING-SOURCE'"))
      .toMatchObject({ rowCount: 1 });
    expect(await database.query("SELECT id, batch_id, quantity FROM warehouse_outbound_lines WHERE id = 'LINE-CONFIRMED-SOURCE'"))
      .toMatchObject({ rowCount: 1 });
    expect(await database.query('SELECT id FROM warehouse_outbound_source_file_attempts WHERE source_file_id = $1', [first.sourceFileId]))
      .toMatchObject({ rowCount: 1 });
    expect((await database.query<{ count: number }>("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '归档出库源文件'")).rows[0]?.count).toBe(2);
    expect((await database.query<{ count: number }>("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '轮换出库源文件原件'")).rows[0]?.count).toBe(1);

    await expect(database.query('UPDATE warehouse_outbound_source_files SET original_filename = $1 WHERE id = $2', ['篡改.xlsx', second.sourceFileId]))
      .rejects.toMatchObject({ code: '55000' });
    await expect(database.query('UPDATE warehouse_outbound_source_files SET file_content = $1 WHERE id = $2', [Buffer.from('changed'), second.sourceFileId]))
      .rejects.toMatchObject({ code: '55000' });
    await expect(database.query('UPDATE warehouse_outbound_source_files SET file_content = $1 WHERE id = $2', [content, first.sourceFileId]))
      .rejects.toMatchObject({ code: '55000' });
  });

  it('isolates retained originals by warehouse and by unassigned uploader', async () => {
    const database = await databaseForTest();
    const otherOperator = { id: 'U-SOURCE-OTHER', name: '另一上传人' };
    const warehouseFirst = await archiveOutboundSourceFile(database, {
      content: Buffer.from('warehouse first'), sourceFilename: '仓一旧.xlsx', warehouseId: 'WH-SOURCE', operator
    });
    const otherWarehouse = await archiveOutboundSourceFile(database, {
      content: Buffer.from('other warehouse'), sourceFilename: '仓二.xlsx', warehouseId: 'WH-OTHER', operator
    });
    const unassignedFirst = await archiveOutboundSourceFile(database, {
      content: Buffer.from('operator first'), sourceFilename: '待选仓旧.xlsx', operator
    });
    const otherUnassigned = await archiveOutboundSourceFile(database, {
      content: Buffer.from('other operator'), sourceFilename: '另一人待选仓.xlsx', operator: otherOperator
    });
    const warehouseLatest = await archiveOutboundSourceFile(database, {
      content: Buffer.from('warehouse latest'), sourceFilename: '仓一新.xlsx', warehouseId: 'WH-SOURCE', operator
    });
    const unassignedLatest = await archiveOutboundSourceFile(database, {
      content: Buffer.from('operator latest'), sourceFilename: '待选仓新.xlsx', operator
    });

    const current = await listOutboundSourceFiles(database, { pageSize: 100 });
    expect(current.total).toBe(4);
    expect(new Set(current.files.map((file) => file.sourceFileId))).toEqual(new Set([
      otherWarehouse.sourceFileId,
      otherUnassigned.sourceFileId,
      warehouseLatest.sourceFileId,
      unassignedLatest.sourceFileId
    ]));
    expect((await listOutboundSourceFiles(database, { pageSize: 100, includeRetired: true })).total).toBe(6);
    await expect(getOutboundSourceFileContent(database, warehouseFirst.sourceFileId)).rejects.toMatchObject({ status: 410 });
    await expect(getOutboundSourceFileContent(database, unassignedFirst.sourceFileId)).rejects.toMatchObject({ status: 410 });
    await expect(getOutboundSourceFileContent(database, otherWarehouse.sourceFileId)).resolves.toMatchObject({ content: Buffer.from('other warehouse') });
    await expect(getOutboundSourceFileContent(database, otherUnassigned.sourceFileId)).resolves.toMatchObject({ content: Buffer.from('other operator') });
  });

  it('serializes concurrent uploads so one warehouse retains exactly one current original', async () => {
    const database = await databaseForTest();
    const uploads = await Promise.all([
      archiveOutboundSourceFile(database, {
        content: Buffer.from('concurrent one'), sourceFilename: '并发一.xlsx', warehouseId: 'WH-SOURCE', operator
      }),
      archiveOutboundSourceFile(database, {
        content: Buffer.from('concurrent two'), sourceFilename: '并发二.xlsx', warehouseId: 'WH-SOURCE', operator
      })
    ]);

    const current = await listOutboundSourceFiles(database, { pageSize: 100 });
    expect(current.total).toBe(1);
    expect(uploads.map((upload) => upload.sourceFileId)).toContain(current.files[0]?.sourceFileId);
    const history = await listOutboundSourceFiles(database, { pageSize: 100, includeRetired: true });
    expect(history.total).toBe(2);
    expect(history.files.filter((file) => file.contentAvailable)).toHaveLength(1);
    expect((await database.query<{ count: number }>("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '轮换出库源文件原件'")).rows[0]?.count).toBe(1);
  });

  it('checks size, warehouse and stored-byte integrity with stable workflow errors', async () => {
    const database = await databaseForTest();
    await expect(archiveOutboundSourceFile(database, {
      content: Buffer.alloc(OUTBOUND_SOURCE_FILE_MAX_BYTES + 1),
      sourceFilename: '过大.xlsx',
      operator
    })).rejects.toMatchObject({ status: 413, code: 'OUTBOUND_SOURCE_FILE_TOO_LARGE' });
    await expect(archiveOutboundSourceFile(database, {
      content: Buffer.from('bytes'),
      sourceFilename: '未知仓.xlsx',
      warehouseId: 'WH-NOT-FOUND',
      operator
    })).rejects.toMatchObject({ status: 404, code: 'OUTBOUND_SOURCE_FILE_WAREHOUSE_NOT_FOUND' });

    const corruptId = `OSF-${randomUUID()}`;
    await database.query(`INSERT INTO warehouse_outbound_source_files
      (id, original_filename, file_content, sha256, byte_size, uploaded_by_user_id, uploaded_by_name)
      VALUES ($1, '损坏.xlsx', $2, $3, $4, $5, $6)`, [corruptId, Buffer.from('corrupt'), '0'.repeat(64), 7, operator.id, operator.name]);
    await expect(getOutboundSourceFileContent(database, corruptId)).rejects.toMatchObject({
      status: 409,
      code: 'OUTBOUND_SOURCE_FILE_INTEGRITY_FAILED'
    });
  });

  it('appends safe attempts and resolves the latest live batch status from a direct source link first', async () => {
    const database = await databaseForTest();
    const archived = await archiveOutboundSourceFile(database, {
      content: Buffer.from('attempt workbook'),
      sourceFilename: '处理记录.xlsx',
      warehouseId: 'WH-SOURCE',
      operator
    });
    await insertBatch(database, { id: 'BATCH-ATTEMPT', sourceFileId: archived.sourceFileId, status: 'processing' });
    const attempt = await appendOutboundSourceFileAttempt(database, archived.sourceFileId, {
      stage: 'preview',
      status: 'succeeded',
      operator,
      batchId: 'BATCH-ATTEMPT',
      template: { id: 'TPL-1', version: 2, type: 'runjia' },
      scope: { mode: 'month_range', start: '2026-08-01', end: '2026-08-31' }
    });
    expect(attempt).toMatchObject({
      sourceFileId: archived.sourceFileId,
      stage: 'preview',
      status: 'succeeded',
      batchId: 'BATCH-ATTEMPT',
      template: { id: 'TPL-1', version: 2, type: 'runjia' },
      scope: { mode: 'month_range', start: '2026-08-01', end: '2026-08-31' }
    });
    await appendOutboundSourceFileAttempt(database, archived.sourceFileId, {
      stage: 'recheck',
      status: 'failed',
      operator,
      errorCode: 'OUTBOUND_IMPORT_XLSX_INVALID'
    });
    await expect(appendOutboundSourceFileAttempt(database, archived.sourceFileId, {
      stage: 'inspect',
      status: 'failed',
      operator,
      errorCode: 'parser said customer amount 123.45'
    })).rejects.toMatchObject({ code: 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID' });

    await database.query("UPDATE warehouse_outbound_import_batches SET status = 'confirmed' WHERE id = 'BATCH-ATTEMPT'");
    const listed = await listOutboundSourceFiles(database);
    const listedSource = listed.files.find((file) => file.sourceFileId === archived.sourceFileId);
    expect(listedSource).toMatchObject({
      batchId: 'BATCH-ATTEMPT',
      batchStatus: 'confirmed',
      latestAttempt: { stage: 'recheck', status: 'failed', errorCode: 'OUTBOUND_IMPORT_XLSX_INVALID' }
    });
    expect(JSON.stringify(listedSource)).not.toContain('TPL-1');
    const storedAttempt = (await database.query<{
      template_id: string;
      template_version: number;
      scope_mode: string;
      scope_start: string;
      scope_end: string;
    }>(`SELECT template_id, template_version, scope_mode, scope_start::text, scope_end::text
      FROM warehouse_outbound_source_file_attempts WHERE id = $1`, [attempt.attemptId])).rows[0];
    expect(storedAttempt).toEqual({
      template_id: 'TPL-1',
      template_version: 2,
      scope_mode: 'month_range',
      scope_start: '2026-08-01',
      scope_end: '2026-08-31'
    });

    const legacyLinked = await archiveOutboundSourceFile(database, {
      content: Buffer.from('legacy attempt link'),
      sourceFilename: '旧关联.xlsx',
      operator
    });
    await insertBatch(database, { id: 'BATCH-LEGACY-LINK', status: 'previewed' });
    await appendOutboundSourceFileAttempt(database, legacyLinked.sourceFileId, {
      stage: 'preview', status: 'succeeded', operator, batchId: 'BATCH-LEGACY-LINK'
    });
    expect((await listOutboundSourceFiles(database)).files.find((file) => file.sourceFileId === legacyLinked.sourceFileId))
      .toMatchObject({ batchId: 'BATCH-LEGACY-LINK', batchStatus: 'previewed' });

    await insertBatch(database, { id: 'BATCH-CORRECTED-WAREHOUSE', warehouseId: 'WH-OTHER' });
    await expect(appendOutboundSourceFileAttempt(database, archived.sourceFileId, {
      stage: 'confirm', status: 'succeeded', operator, batchId: 'BATCH-CORRECTED-WAREHOUSE'
    })).resolves.toMatchObject({ batchId: 'BATCH-CORRECTED-WAREHOUSE' });

    const anotherSource = await archiveOutboundSourceFile(database, {
      content: Buffer.from('another source'), sourceFilename: '另一原件.xlsx', warehouseId: 'WH-OTHER', operator
    });
    await insertBatch(database, { id: 'BATCH-OTHER-SOURCE', warehouseId: 'WH-OTHER', sourceFileId: anotherSource.sourceFileId });
    await expect(appendOutboundSourceFileAttempt(database, archived.sourceFileId, {
      stage: 'confirm', status: 'succeeded', operator, batchId: 'BATCH-OTHER-SOURCE'
    })).rejects.toMatchObject({ code: 'OUTBOUND_SOURCE_FILE_BATCH_MISMATCH' });
    await expect(database.query('DELETE FROM warehouse_outbound_source_files WHERE id = $1', [archived.sourceFileId]))
      .rejects.toMatchObject({ code: '23503' });
  });

  it('finishes one attempt row idempotently and creates a new row only when retrying a failed attempt', async () => {
    const database = await databaseForTest();
    const archived = await archiveOutboundSourceFile(database, {
      content: Buffer.from('attempt lifecycle'), sourceFilename: '生命周期.xlsx', warehouseId: 'WH-SOURCE', operator
    });
    await insertBatch(database, { id: 'BATCH-LIFECYCLE', sourceFileId: archived.sourceFileId });
    const started = await appendOutboundSourceFileAttempt(database, archived.sourceFileId, {
      stage: 'confirm', status: 'started', operator, batchId: 'BATCH-LIFECYCLE'
    });
    await completeOutboundSourceFileAttempt(database, started.attemptId, { status: 'failed', errorCode: 'OUTBOUND_IMPORT_CONFIRM_FAILED' });
    await expect(completeOutboundSourceFileAttempt(database, started.attemptId, {
      status: 'failed', errorCode: 'OUTBOUND_IMPORT_CONFIRM_FAILED'
    })).resolves.toBeUndefined();
    const restartedId = await restartOutboundSourceFileAttempt(database, started.attemptId);
    expect(restartedId).toMatch(/^OSA-/);
    expect(restartedId).not.toBe(started.attemptId);
    await completeOutboundSourceFileAttempt(database, restartedId!, { status: 'succeeded' });

    expect((await database.query(`SELECT id, batch_id, stage, status, error_code
      FROM warehouse_outbound_source_file_attempts WHERE id = $1`, [started.attemptId])).rows[0]).toEqual(
      { id: started.attemptId, batch_id: 'BATCH-LIFECYCLE', stage: 'confirm', status: 'failed', error_code: 'OUTBOUND_IMPORT_CONFIRM_FAILED' }
    );
    expect((await database.query(`SELECT id, batch_id, stage, status, error_code
      FROM warehouse_outbound_source_file_attempts WHERE id = $1`, [restartedId])).rows[0]).toEqual(
      { id: restartedId, batch_id: 'BATCH-LIFECYCLE', stage: 'confirm', status: 'succeeded', error_code: null }
    );
    await expect(completeOutboundSourceFileAttempt(database, started.attemptId, { status: 'succeeded' }))
      .rejects.toMatchObject({ code: 'OUTBOUND_SOURCE_FILE_ATTEMPT_ALREADY_COMPLETED' });
  });

  it('rolls the archive back when its audit record cannot be written', async () => {
    const database = await databaseForTest();
    const current = await archiveOutboundSourceFile(database, {
      content: Buffer.from('must remain'), sourceFilename: '原件.xlsx', warehouseId: 'WH-SOURCE', operator
    });
    await database.query(`CREATE FUNCTION fail_outbound_source_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.action = '轮换出库源文件原件' THEN RAISE EXCEPTION 'forced rotation audit failure'; END IF;
        RETURN NEW;
      END $$`);
    await database.query(`CREATE TRIGGER fail_outbound_source_audit
      BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_outbound_source_audit()`);

    await expect(archiveOutboundSourceFile(database, {
      content: Buffer.from('replacement must roll back'),
      sourceFilename: '审计失败.xlsx',
      warehouseId: 'WH-SOURCE',
      operator
    })).rejects.toThrow('forced rotation audit failure');
    expect((await listOutboundSourceFiles(database, { includeRetired: true })).total).toBe(1);
    expect((await getOutboundSourceFileContent(database, current.sourceFileId))?.content).toEqual(Buffer.from('must remain'));
    expect((await database.query<{ count: number }>("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '归档出库源文件'")).rows[0]?.count).toBe(1);
  });
});
