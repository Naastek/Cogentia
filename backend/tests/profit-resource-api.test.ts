import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('profit resource scope and evidence', () => {
  const apps: Awaited<ReturnType<typeof createApp>>[] = [];
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
  });
  async function setup() {
    const app = await createApp({ databaseUrl: await testDatabaseUrl() });
    apps.push(app);
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    const login = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
    return { app, token: login.body.data.token as string, database: app.locals.stagingDatabase! };
  }
  async function quote(database: NonNullable<Awaited<ReturnType<typeof createApp>>['locals']['stagingDatabase']>, id: string, month: string, amount: number) {
    await database.database.prepare(`INSERT INTO channel_quotes (id, channel, channel_label, sales_unit_code, status, data_json)
      VALUES (?, 'local-trial', '本地试算', 'LOCAL-MISSING-COST', '待复核', ?)`)
      .run(id, JSON.stringify({ id, channel: 'local-trial', channelLabel: '本地试算', quotePrice: amount, quoteStatus: 'active', salesUnitCode: 'LOCAL-MISSING-COST', settlementMonth: month }));
  }
  it('filters the entire coherent resource by month and never substitutes missing cost or refunds with zero', async () => {
    const { app, token, database } = await setup();
    await quote(database, 'LOCAL-QUOTE-A', '2026-08', 125);
    await quote(database, 'LOCAL-QUOTE-B', '2026-09', 350);
    await database.database.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
      VALUES ('LOCAL-CLOSE', '2026-08', 1, '已锁账', '{}', '{}')`).run();
    const response = await request(app).get('/api/profit-dashboard/resource?month=2026-08').set('Authorization', `Bearer ${token}`).expect(200);
    expect(response.body.data.summary).toMatchObject({ salesAmount: 125, refunds: null, refundRatio: null, productGrossProfit: null, fulfillmentProfit: null, channelContributionProfit: null });
    expect(response.body.data.coverage).toMatchObject({ quoteCount: 1, missingCostQuotes: 1, missingExpressQuotes: 1, refundCoverage: 'not_integrated' });
    expect(response.body.data.context).toMatchObject({ scopeKey: 'quote-trial:2026-08', months: ['2026-08'], calculation: 'trial', completeness: 'incomplete', monthClose: [{ month: '2026-08', state: 'locked' }] });
    expect(response.body.data.context.missingInputs).toContain('product_cost');
    expect(response.body.data.channelContribution[0]).toMatchObject({ settlementMonth: '2026-08', netSales: 125, productGrossProfit: null, expressCost: null });
    const total = await request(app).get('/api/profit-dashboard/resource').set('Authorization', `Bearer ${token}`).expect(200);
    expect(total.body.data.summary.salesAmount).toBe(475);
    expect(total.body.data.context.monthClose).toEqual([{ month: '2026-08', state: 'locked' }, { month: '2026-09', state: 'no_close_record' }]);
    expect(total.body.data.channelContribution[0].settlementMonth).toBe('全部期间汇总');
  });
  it('distinguishes no input and no close record, and rejects unsupported scopes', async () => {
    const { app, token } = await setup();
    const response = await request(app).get('/api/profit-dashboard/resource?month=2026-07').set('Authorization', `Bearer ${token}`).expect(200);
    expect(response.body.data.context).toMatchObject({ completeness: 'no_data', missingInputs: [], monthClose: [{ month: '2026-07', state: 'no_close_record' }] });
    expect(response.body.data.summary.salesAmount).toBeUndefined();
    expect(response.body.data.summary.refunds).toBeNull();
    for (const query of ['month=2026-13', 'month=2026-08&month=2026-09', 'month=2026-08&owner=someone']) {
      await request(app).get(`/api/profit-dashboard/resource?${query}`).set('Authorization', `Bearer ${token}`).expect(400);
    }
    await request(app).get('/api/profit-dashboard/resource').expect(401);
  });
  it('keeps mixed missing amounts unknown and aggregates two shops at platform grain without assigning unallocated expenses', async () => {
    const { app, token, database } = await setup();
    await database.database.prepare(`INSERT INTO products (product_id, product_code, product_name, status, data_json)
      VALUES ('P-PROFIT-COMPLETE', 'P-PROFIT-COMPLETE', '利润完整成本产品', '启用', ?::jsonb)`).run(JSON.stringify({
      productId: 'P-PROFIT-COMPLETE', productCode: 'P-PROFIT-COMPLETE', productName: '利润完整成本产品', status: '启用'
    }));
    await database.database.prepare(`INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json)
      VALUES ('SU-PROFIT-COMPLETE', 'P-PROFIT-COMPLETE', 'SKU-PROFIT-COMPLETE', '启用', ?::jsonb)`).run(JSON.stringify({
      salesUnitId: 'SU-PROFIT-COMPLETE', salesUnitCode: 'SKU-PROFIT-COMPLETE', salesUnitName: '利润测试货品',
      components: [{ productId: 'P-PROFIT-COMPLETE', quantity: 1 }]
    }));
    await database.database.prepare(`INSERT INTO product_cost_versions
      (id, product_id, version_no, status, effective_from, data_json)
      VALUES ('PCV-PROFIT-COMPLETE', 'P-PROFIT-COMPLETE', 'V1', 'active', '2026-08-01', ?::jsonb)`).run(JSON.stringify({ snapshot: { factoryCost: 20, expressCost: 5 } }));

    const insertQuote = database.database.prepare(`INSERT INTO channel_quotes
      (id, channel, channel_label, sales_unit_code, status, data_json) VALUES (?, 'douyin', '抖音', 'SKU-PROFIT-COMPLETE', '待复核', ?::jsonb)`);
    await insertQuote.run('QUOTE-SHOP-A', JSON.stringify({ id: 'QUOTE-SHOP-A', channel: 'douyin', channelLabel: '抖音', shop: '店铺甲', ownerUser: '负责人甲', quotePrice: 100, quoteStatus: 'active', salesUnitCode: 'SKU-PROFIT-COMPLETE', settlementMonth: '2026-08' }));
    await insertQuote.run('QUOTE-SHOP-B-MISSING', JSON.stringify({ id: 'QUOTE-SHOP-B-MISSING', channel: 'douyin', channelLabel: '抖音', shop: '店铺乙', ownerUser: '负责人乙', quoteStatus: 'active', salesUnitCode: 'SKU-PROFIT-COMPLETE', settlementMonth: '2026-08' }));

    const insertExpense = database.database.prepare(`INSERT INTO profit_expense_ledger
      (id, expense_date, category, amount, status, data_json) VALUES (?, '2026-08-15', '其他费用', ?, '已确认', ?::jsonb)`);
    await insertExpense.run('EXPENSE-UNALLOCATED-VALID', 30, JSON.stringify({ id: 'EXPENSE-UNALLOCATED-VALID', expenseDate: '2026-08-15', category: '其他费用', amount: 30, source: '未分摊总部费用', settlementMonth: '2026-08', status: '已确认' }));
    await insertExpense.run('EXPENSE-UNALLOCATED-MISSING', null, JSON.stringify({ id: 'EXPENSE-UNALLOCATED-MISSING', expenseDate: '2026-08-15', category: '其他费用', source: '待补金额费用', settlementMonth: '2026-08', status: '待确认' }));

    const insertAttribution = database.database.prepare(`INSERT INTO performance_attributions
      (id, owner, attribution_ratio, attribution_amount, status, data_json) VALUES (?, ?, ?, ?, '待确认', ?::jsonb)`);
    await insertAttribution.run('ATTR-VALID', '归因甲', 0.2, 20, JSON.stringify({ id: 'ATTR-VALID', owner: '归因甲', role: '销售', salesAmount: 100, attributionAmount: 20, settlementMonth: '2026-08', status: '待确认' }));
    await insertAttribution.run('ATTR-MISSING', '归因乙', null, null, JSON.stringify({ id: 'ATTR-MISSING', owner: '归因乙', role: '销售', salesAmount: 50, settlementMonth: '2026-08', status: '待确认' }));

    const response = await request(app).get('/api/profit-dashboard/resource?month=2026-08').set('Authorization', `Bearer ${token}`).expect(200);
    const resource = response.body.data;
    expect(resource.coverage).toMatchObject({ quoteCount: 2, missingQuoteAmounts: 1, expenseCount: 2, missingExpenseAmounts: 1, attributionCount: 2, missingAttributionAmounts: 1, missingCostQuotes: 0, missingExpressQuotes: 0 });
    expect(resource.context.missingInputs).toEqual(expect.arrayContaining(['quote_amount', 'expense_amount', 'attribution_amount']));
    expect(resource.summary).toMatchObject({ salesAmount: null, netSales: null, totalExpense: null, productGrossProfit: null, fulfillmentProfit: null, channelContributionProfit: null, contributionMargin: null, expenseRatio: null });

    const platformRows = resource.channelContribution.filter((row: { channel: string }) => row.channel === 'douyin');
    expect(platformRows).toHaveLength(1);
    expect(platformRows[0]).toMatchObject({ shop: '平台汇总（不分配至店铺）', owner: '多来源汇总', netSales: null });
    expect(resource.channelContribution).toEqual(expect.arrayContaining([expect.objectContaining({ channel: '未归属', shop: '平台汇总（不分配至店铺）', otherChannelExpenses: null })]));
    expect(JSON.stringify(resource.channelContribution)).not.toMatch(/店铺甲|店铺乙|负责人甲|负责人乙/);
    expect(resource.influencers).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'ATTR-VALID', salesAmount: null, attributionAmount: null, contributionProfit: null }),
      expect.objectContaining({ id: 'ATTR-MISSING', salesAmount: null, attributionAmount: null, contributionProfit: null })
    ]));
    expect(resource.expenseLedger).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'EXPENSE-UNALLOCATED-VALID', amount: 30 })]));
    const missingExpense = resource.expenseLedger.find((row: { id: string }) => row.id === 'EXPENSE-UNALLOCATED-MISSING');
    expect(missingExpense).toBeDefined();
    expect(missingExpense.amount).not.toBe(0);
  });
  it('does not grant monthly-close or financial field access through profit page access', async () => {
    const { app, database } = await setup();
    // Profit viewer fixture excludes financial fields and month-close permissions.
    await database.database.prepare("UPDATE roles SET permissions_json = (permissions_json::jsonb || '[\"profit.view\"]'::jsonb)::text WHERE id = 'marketing_manager'").run();
    await quote(database, 'LOCAL-QUOTE-PRIVATE', '2026-08', 1234.56);
    const login = await request(app).post('/api/auth/login').send({ loginAccount: 'huangshimin', password: 'Demo123!' }).expect(200);
    await request(app).post('/api/auth/password').set('Authorization', `Bearer ${login.body.data.token}`).send({ currentPassword: 'Demo123!', newPassword: 'Local-UI-Profit-2026!' }).expect(200);
    const activated = await request(app).post('/api/auth/login').send({ loginAccount: 'huangshimin', password: 'Local-UI-Profit-2026!' }).expect(200);
    const response = await request(app).get('/api/profit-dashboard/resource?month=2026-08').set('Authorization', `Bearer ${activated.body.data.token}`).expect(200);
    expect(response.body.data.summary.salesAmount).toBeNull();
    expect(JSON.stringify(response.body.data)).not.toContain('1234.56');
    expect(response.body.data.context.monthClose).toEqual([{ month: '2026-08', state: 'unavailable_by_permission' }]);
  });
});
