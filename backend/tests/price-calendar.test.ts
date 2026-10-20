import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { calculate, preview, validatePlan, type PricePlan, type PriceRule } from '../src/workflows/priceCalendar/model.js';
import { getPriceCalendar, savePriceCalendar } from '../src/workflows/priceCalendar/service.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import request from './helpers/request.js';

const from = '2026-10-01', to = '2026-10-31';
function rule(id: string, patch: Partial<PriceRule> = {}): PriceRule {
  return { id, name: id, from, to, kind: 'percent', value: 1000, basis: { kind: 'previous' }, thresholdBasis: { kind: 'previous' }, thresholdCents: 0,
    productIds: [], audiences: ['regular', 'new', 'returning'], exclusiveGroup: '', archived: false, ...patch };
}
function plan(rules: PriceRule[] = [], priceCents: number | null = 10000): PricePlan {
  return { listings: [{ id: 'listing', productId: 'P-1', from, to, priceCents }], rules };
}
describe('price calendar calculation contract', () => {
  it('distinguishes unknown from zero and rounds each percent step in integer cents', () => {
    expect(calculate(plan([], null), 'P-1', from, 'regular').priceCents).toBeNull();
    expect(calculate(plan([], 0), 'P-1', from, 'regular').priceCents).toBe(0);
    const result = calculate(validatePlan(plan([rule('half', { value: 5000 }), rule('second', { value: 5000 })], 101)), 'P-1', from, 'regular');
    expect(result.priceCents).toBe(25);
    expect(result.steps.map(step => [step.basisCents, step.reductionCents, step.afterCents])).toEqual([[101, 51, 50], [50, 25, 25]]);
  });
  it('makes order and named/listing bases affect actual arithmetic', () => {
    const flat = rule('flat', { kind: 'flat', value: 1000 });
    const percent = rule('percent');
    expect(calculate(validatePlan(plan([flat, percent])), 'P-1', from, 'regular').priceCents).toBe(8100);
    expect(calculate(validatePlan(plan([percent, flat])), 'P-1', from, 'regular').priceCents).toBe(8000);
    const named = rule('named', { basis: { kind: 'step', ruleId: 'flat' } });
    const result = calculate(validatePlan(plan([flat, percent, named])), 'P-1', from, 'regular');
    expect(result.priceCents).toBe(7200);
    expect(result.steps[2]?.basisCents).toBe(9000);
    expect(calculate(validatePlan(plan([flat, rule('listing-basis', { basis: { kind: 'listing' } })])), 'P-1', from, 'regular').priceCents).toBe(8000);
  });
  it('enforces inclusive dates, audience, product scope and first qualifying exclusive rule', () => {
    const rules = [rule('unmet', { kind: 'threshold', thresholdCents: 20000, value: 1000, exclusiveGroup: 'coupon' }),
      rule('new', { kind: 'flat', value: 500, audiences: ['new'], exclusiveGroup: 'coupon', from: '2026-10-10', to: '2026-10-11' }),
      rule('fallback', { kind: 'flat', value: 200, exclusiveGroup: 'coupon' }), rule('other-product', { productIds: ['P-2'] })];
    const valid = validatePlan(plan(rules));
    expect(calculate(valid, 'P-1', '2026-10-10', 'new').priceCents).toBe(9500);
    expect(calculate(valid, 'P-1', '2026-10-11', 'new').priceCents).toBe(9500);
    expect(calculate(valid, 'P-1', '2026-10-12', 'new').priceCents).toBe(9800);
    expect(calculate(valid, 'P-1', '2026-10-10', 'returning').priceCents).toBe(9800);
    expect(preview(valid, 'P-1', '2026-10-10', '2026-10-11')).toHaveLength(2);
  });
  it('rejects missing, reordered, cyclic, archived and conditionally inactive dependencies', () => {
    const base = rule('base'), dependent = rule('dependent', { basis: { kind: 'step', ruleId: 'base' } });
    for (const rules of [[dependent], [dependent, base], [{ ...base, basis: { kind: 'step' as const, ruleId: 'dependent' } }, dependent], [{ ...base, archived: true }, dependent], [{ ...base, audiences: ['new' as const] }, dependent], [{ ...base, to: '2026-10-30' }, dependent]]) {
      expect(() => validatePlan(plan(rules))).toThrow();
    }
    expect(() => validatePlan(plan([rule('winner', { exclusiveGroup: 'x' }), { ...base, exclusiveGroup: 'x' }, dependent]))).toThrow(/引用/);
  });
  it('checks all dates and customer groups, rejects negative money, overlap, bad dates and fractional cents', () => {
    expect(() => validatePlan(plan([rule('too-much', { kind: 'flat', value: 10001, from: '2026-10-31', audiences: ['returning'] })]))).toThrow(/2026-10-31/);
    expect(() => validatePlan({ ...plan(), listings: [...plan().listings, { ...plan().listings[0]!, id: 'overlap' }] })).toThrow(/重叠/);
    expect(() => validatePlan(plan([rule('bad-date', { from: '2026-02-30' })]))).toThrow();
    expect(() => validatePlan(plan([], 1.5))).toThrow();
    expect(() => validatePlan(plan([rule('over-percent', { value: 10001 })]))).toThrow();
    expect(() => preview(plan(), 'P-1', '2026-01-01', '2026-12-31')).toThrow(/93/);
    expect(calculate(validatePlan(plan([rule('set', { kind: 'price', value: 12000 })])), 'P-1', from, 'regular').priceCents).toBe(12000);
  });
});

describe('price calendar persistence and authorization', () => {
  const apps: Awaited<ReturnType<typeof createApp>>[] = [];
  afterEach(async () => { for (const app of apps.splice(0)) await app.locals.stagingDatabase.close(); });
  async function setup() {
    const app = await createApp({ databaseUrl: await testDatabaseUrl(`price-calendar-${randomUUID()}`) }); apps.push(app);
    const db = app.locals.stagingDatabase;
    await db.database.prepare("INSERT INTO products(product_id,product_code,product_name,status,data_json) VALUES('P-1','CAL-1','合成日历产品','启用','{}')").run();
    await db.database.prepare("INSERT INTO platform_shops(id,channel,platform,shop,status,data_json) VALUES('S-1','tmall','天猫','合成店铺','启用','{}'),('S-2','tmall','天猫','合成二店','启用','{}')").run();
    return { app, db };
  }
  it('isolates stores, serializes versions, preserves history and protects referenced products/stores', async () => {
    const { db } = await setup();
    const results = await Promise.allSettled(['a', 'b'].map(actor => savePriceCalendar(db, 'S-1', { expectedVersion: 0, plan: plan() }, actor)));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect((results.find(result => result.status === 'rejected') as PromiseRejectedResult).reason.code).toBe('PRICE_CALENDAR_CHANGED');
    expect((await getPriceCalendar(db, 'S-2')).version).toBe(0);
    await savePriceCalendar(db, 'S-1', { expectedVersion: 1, plan: plan([rule('discount')]) }, 'a');
    expect((await db.query('SELECT version FROM price_calendar_plans')).rows).toHaveLength(2);
    await expect(db.query("DELETE FROM products WHERE product_id='P-1'")).rejects.toThrow();
    await expect(db.query("DELETE FROM platform_shops WHERE id='S-1'")).rejects.toThrow();
    await db.database.prepare("INSERT INTO month_close_snapshots(id,settlement_month,locked,snapshot_type,data_json) VALUES('CAL-LOCK','2026-10',1,'month_close','{}')").run();
    await expect(savePriceCalendar(db, 'S-1', { expectedVersion: 2, plan: plan() }, 'a')).resolves.toMatchObject({ version: 3 });
    expect((await getPriceCalendar(db, 'S-1')).version).toBe(3);
  });
  it('requires view plus sensitive-field permissions on reads/preview and edit on writes', async () => {
    const { app, db } = await setup();
    await seedDefaultTestUsers(db);
    await request(app).get('/api/price-calendar/catalog').expect(401);
    const login = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
    const auth = `Bearer ${login.body.data.token}`;
    await request(app).put('/api/price-calendar/S-1').set('Authorization', auth).send({ expectedVersion: 0, plan: plan() }).expect(200);
    await db.database.prepare("UPDATE roles SET permissions_json=? WHERE id='system_admin'").run(JSON.stringify(['quote.view']));
    await request(app).get('/api/price-calendar/S-1').set('Authorization', auth).expect(403);
    await request(app).post('/api/price-calendar/S-1/preview').set('Authorization', auth).send({ plan: plan(), productId: 'P-1', from, to }).expect(403);
    await db.database.prepare("UPDATE roles SET permissions_json=? WHERE id='system_admin'").run(JSON.stringify(['quote.view', 'quote.field.view']));
    const read = await request(app).get('/api/price-calendar/S-1').set('Authorization', auth).expect(200);
    expect(read.body.data.plan.listings[0].priceCents).toBe(10000);
    await request(app).put('/api/price-calendar/S-1').set('Authorization', auth).send({ expectedVersion: 1, plan: plan() }).expect(403);
    const previewed = await request(app).post('/api/price-calendar/S-1/preview').set('Authorization', auth).send({ plan: plan(), productId: 'P-1', from, to }).expect(200);
    expect(previewed.body.data.days[0].scenarios.regular.priceCents).toBe(10000);
  });

  it('rechecks page visibility and rejects archived-store writes without adding versions', async () => {
    const { app, db } = await setup();
    await seedDefaultTestUsers(db);
    const login = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
    const auth = `Bearer ${login.body.data.token}`;
    await request(app).put('/api/price-calendar/S-1').set('Authorization', auth).send({ expectedVersion: 0, plan: plan() }).expect(200);
    await db.query("UPDATE roles SET data_json=jsonb_set(data_json,'{visiblePages}','[]'::jsonb) WHERE id='system_admin'");
    await request(app).get('/api/price-calendar/catalog').set('Authorization', auth).expect(403);
    await request(app).post('/api/price-calendar/S-1/preview').set('Authorization', auth).send({ plan: plan(), productId: 'P-1', from, to }).expect(403);
    await request(app).put('/api/price-calendar/S-1').set('Authorization', auth).send({ expectedVersion: 1, plan: plan() }).expect(403);
    await db.query("UPDATE roles SET data_json=jsonb_set(data_json,'{visiblePages}','null'::jsonb) WHERE id='system_admin'");
    await db.query("UPDATE platform_shops SET status='已归档' WHERE id='S-1'");
    const denied = await request(app).put('/api/price-calendar/S-1').set('Authorization', auth).send({ expectedVersion: 1, plan: plan([rule('discount')]) }).expect(409);
    expect(denied.body.error.code).toBe('PRICE_CALENDAR_SHOP_ARCHIVED');
    expect((await getPriceCalendar(db, 'S-1')).version).toBe(1);
  });
  it('serializes a save behind a real month-close transaction and succeeds after the historical record commits', async () => {
    const { db } = await setup();
    // Synthetic confirmed import satisfies the actual close preflight; no lock/check is mocked.
    await db.query(`INSERT INTO warehouse_outbound_import_batches
      (id,warehouse_id,source_filename,template_type,settlement_month,status,row_count,validation_json,data_json)
      VALUES ('CAL-CONFIRMED','WH-AH-CZ','synthetic-calendar.xlsx','standard','2026-10','confirmed',0,'{}','{}')`);
    let entered!: () => void, release!: () => void;
    const holding = new Promise<void>(resolve => { entered = resolve; });
    const continueLock = new Promise<void>(resolve => { release = resolve; });
    const locking = db.transaction(async () => {
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ['settlement-month:2026-10']);
      await db.query("INSERT INTO month_close_snapshots(id,settlement_month,locked,snapshot_type,data_json) VALUES('CAL-RACE','2026-10',1,'month_close','{}')");
      entered(); await continueLock;
    });
    await Promise.race([holding, locking.then(() => { throw new Error('lock callback not reached'); })]);
    const saving = savePriceCalendar(db, 'S-1', { expectedVersion: 0, plan: plan() }, 'synthetic-admin');
    const saved = expect(saving).resolves.toMatchObject({ version: 1 });
    try {
      await vi.waitFor(async () => {
        const waiting = await db.query("SELECT count(*) AS count FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE a.datname=current_database() AND l.locktype='advisory' AND NOT l.granted");
        expect(Number(waiting.rows[0].count)).toBeGreaterThan(0);
      });
    } finally { release(); }
    await locking; await saved;
    expect((await getPriceCalendar(db, 'S-1')).version).toBe(1);
    expect((await getPriceCalendar(db, 'S-1')).lockedMonths).toContain('2026-10');
  });

  it('allows new-month rules and reordering without touching locked historical months', async () => {
    const { db } = await setup();
    const historical = rule('september', { from: '2026-09-01', to: '2026-09-30', kind: 'flat', value: 100 });
    const october = rule('october', { kind: 'flat', value: 100 });
    const initial = plan([historical, october]);
    await savePriceCalendar(db, 'S-1', { expectedVersion: 0, plan: initial }, 'a');
    await db.database.prepare("INSERT INTO month_close_snapshots(id,settlement_month,locked,snapshot_type,data_json) VALUES('CAL-OLD-LOCK','2026-09',1,'month_close','{}')").run();
    const added = { ...initial, rules: [...initial.rules, rule('new-october')] };
    expect((await savePriceCalendar(db, 'S-1', { expectedVersion: 1, plan: added }, 'a')).version).toBe(2);
    const reordered = { ...added, rules: [historical, added.rules[2]!, october] };
    expect((await savePriceCalendar(db, 'S-1', { expectedVersion: 2, plan: reordered }, 'a')).version).toBe(3);
    await expect(savePriceCalendar(db, 'S-1', { expectedVersion: 3, plan: { ...reordered, rules: reordered.rules.map(row => row.id === historical.id ? { ...row, value: 200 } : row) } }, 'a'))
      .resolves.toMatchObject({ version: 4 });
    await db.database.prepare("INSERT INTO month_close_snapshots(id,settlement_month,locked,snapshot_type,data_json) VALUES('CAL-NEW-LOCK','2026-10',1,'month_close','{}')").run();
    await expect(savePriceCalendar(db, 'S-1', { expectedVersion: 4, plan: added }, 'a')).resolves.toMatchObject({ version: 5 });
  });
});
