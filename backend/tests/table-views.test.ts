import { describe, expect, it } from 'vitest';
import type { PostgresExecutor } from '../src/db/connection.js';
import type { StoredTableView, TableViewRepository } from '../src/db/repositories/tableViewsRepository.js';
import { createTableViewWorkflow, TableViewError, type TableViewActor } from '../src/workflows/tableViews.js';

const executor = {} as PostgresExecutor;

function fakeRepository() {
  const views = new Map<string, StoredTableView>();
  const defaults = new Map<string, { viewId: string; kind: 'saved' | 'built-in' }>();
  const legacyPersonal = new Set<string>();
  const repository: TableViewRepository = {
    async listAvailable(userId, roleIds, tableKey) {
      return [...views.values()].filter((view) => view.tableKey === tableKey && (view.scope === 'system' || view.scope === 'personal' && view.ownerId === userId || view.scope === 'role' && roleIds.includes(view.ownerId)));
    },
    async findById(viewId) { return views.get(viewId); },
    async insert(view) {
      if ([...views.values()].some((existing) => existing.tableKey === view.tableKey && existing.scope === view.scope && existing.ownerId === view.ownerId && existing.name.toLocaleLowerCase() === view.name.toLocaleLowerCase())) throw new Error('duplicate');
      views.set(view.viewId, { ...view });
    },
    async update(view, expectedVersion) {
      const existing = views.get(view.viewId);
      if (!existing || existing.version !== expectedVersion) return false;
      views.set(view.viewId, { ...view });
      return true;
    },
    async delete(viewId, expectedVersion) {
      const existing = views.get(viewId);
      if (!existing || existing.version !== expectedVersion) return false;
      views.delete(viewId);
      for (const [key, value] of defaults) if (value.kind === 'saved' && value.viewId === viewId) defaults.delete(key);
      return true;
    },
    async clearScopeDefault(tableKey, scope, ownerId, exceptViewId) {
      for (const [viewId, view] of views) {
        if (view.tableKey === tableKey && view.scope === scope && view.ownerId === ownerId && view.viewId !== exceptViewId && view.isDefault) views.set(viewId, { ...view, isDefault: false });
      }
    },
    async getPersonalDefault(userId, tableKey) { return defaults.get(`${userId}:${tableKey}`) ?? null; },
    async hasLegacyPersonalPreference(userId, tableKey) { return legacyPersonal.has(`${userId}:${tableKey}`); },
    async setPersonalDefault(userId, tableKey, viewId) { defaults.set(`${userId}:${tableKey}`, { viewId, kind: 'saved' }); },
    async setCodeDefault(userId, tableKey, viewId) { defaults.set(`${userId}:${tableKey}`, { viewId, kind: 'built-in' }); },
    async clearPersonalDefault(userId, tableKey) { defaults.delete(`${userId}:${tableKey}`); },
    async clearPersonalDefaultIfView(userId, tableKey, viewId) {
      const key = `${userId}:${tableKey}`;
      const selected = defaults.get(key);
      if (selected?.kind === 'saved' && selected.viewId === viewId) defaults.delete(key);
    },
    async roleExists() { return true; },
    async transaction(work) { return work(executor); }
  };
  return { defaults, legacyPersonal, repository, views };
}

function actor(overrides: Partial<TableViewActor> = {}): TableViewActor {
  return {
    userId: 'U-1',
    name: '测试用户',
    roleId: 'product_manager',
    permissions: ['product.view'],
    ...overrides
  };
}

const layout = { columnOrder: ['productName', 'productCode'], sorts: [{ field: 'productName', direction: 'asc' as const }] };

describe('named table views workflow', () => {
  it('keeps an existing personal layout ahead of new shared defaults', async () => {
    const state = fakeRepository();
    state.legacyPersonal.add('U-1:products.main');
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async () => undefined });
    await workflow.create('products.main', { name: '系统日常', scope: 'system', layout, filters: {}, isDefault: true }, actor({ roleId: 'system_admin' }));

    const result = await workflow.available('products.main', actor());

    expect(result.preferredSource).toBe('legacy');
    expect(result.preferredViewId).toBeNull();
    expect(result.views).toHaveLength(1);
  });

  it('isolates personal views and rejects cross-user updates as not found', async () => {
    const state = fakeRepository();
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async () => undefined });
    const created = await workflow.create('products.main', { name: '我的核对', scope: 'personal', layout, filters: { lifecycleStage: 'active' } }, actor());

    expect((await workflow.available('products.main', actor({ userId: 'U-2' }))).views).toEqual([]);
    await expect(workflow.update('products.main', created.viewId, { version: 1, name: '越权修改' }, actor({ userId: 'U-2' })))
      .rejects.toMatchObject({ statusCode: 404, code: 'TABLE_VIEW_NOT_FOUND' });
  });

  it('rejects arbitrary filters and unauthorized sensitive layout columns', async () => {
    const state = fakeRepository();
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async () => undefined });

    await expect(workflow.create('products.main', { name: '任意筛选', scope: 'personal', layout, filters: { privatePayload: 'secret' } }, actor()))
      .rejects.toMatchObject({ code: 'TABLE_VIEW_FILTER_FORBIDDEN' });
    await expect(workflow.create('products.main', { name: '成本列', scope: 'personal', layout: { columnOrder: ['productName', 'standardCost'], sorts: [] }, filters: {} }, actor()))
      .rejects.toMatchObject({ statusCode: 403, code: 'TABLE_VIEW_COLUMN_FORBIDDEN' });
    await expect(workflow.create('products.main', { viewId: 'task.daily', name: '伪造内置视图', scope: 'personal', layout, filters: {} }, actor()))
      .rejects.toMatchObject({ code: 'INVALID_TABLE_VIEW_ID' });
  });

  it('enforces optimistic concurrency and does not audit raw filter values', async () => {
    const state = fakeRepository();
    const audits: Record<string, unknown>[] = [];
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async (_operator, _action, _target, payload) => { audits.push(payload); } });
    const created = await workflow.create('products.main', { name: '生命周期核对', scope: 'personal', layout, filters: { lifecycleStage: 'private-stage-value' } }, actor());
    await workflow.update('products.main', created.viewId, { version: 1, filters: { brandName: 'brand-private-id' } }, actor());

    await expect(workflow.update('products.main', created.viewId, { version: 1, name: '过期写入' }, actor()))
      .rejects.toMatchObject({ statusCode: 409, code: 'TABLE_VIEW_VERSION_CONFLICT' });
    expect(JSON.stringify(audits)).not.toContain('private-stage-value');
    expect(JSON.stringify(audits)).not.toContain('brand-private-id');
    expect(audits.at(-1)).toMatchObject({ filterKeys: ['brandName'], fromVersion: 1, toVersion: 2 });
  });

  it('allows only authorized shared scopes and applies explicit personal selection', async () => {
    const state = fakeRepository();
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async () => undefined });
    await expect(workflow.create('products.main', { name: '角色视图', scope: 'role', ownerId: 'product_manager', layout, filters: {} }, actor()))
      .rejects.toBeInstanceOf(TableViewError);
    const shared = await workflow.create('products.main', { name: '角色视图', scope: 'role', ownerId: 'product_manager', layout, filters: {} }, actor({ permissions: ['product.view', 'role.manage'] }));

    const selected = await workflow.setPreferred('products.main', shared.viewId, actor());

    expect(selected.preferredViewId).toBe(shared.viewId);
    expect(selected.preferredSource).toBe('personal');
  });

  it('falls back to the system default when multiple roles have no explicit priority', async () => {
    const state = fakeRepository();
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async () => undefined });
    const admin = actor({ roleId: 'system_admin', permissions: ['product.view', 'role.manage'] });
    const roleDefault = await workflow.create('products.main', { name: '产品角色默认', scope: 'role', ownerId: 'product_manager', layout, filters: {}, isDefault: true }, admin);
    const systemDefault = await workflow.create('products.main', { name: '系统默认', scope: 'system', layout, filters: {}, isDefault: true }, admin);

    const result = await workflow.available('products.main', actor({ roleIds: ['product_manager', 'content_manager'] }));

    expect(result.views.map((view) => view.viewId)).toContain(roleDefault.viewId);
    expect(result.preferredViewId).toBe(systemDefault.viewId);
    expect(result.preferredSource).toBe('system');
  });

  it('uses the outbound page any-permission projection without exposing amount columns', async () => {
    const state = fakeRepository();
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async () => undefined });
    const inventoryViewer = actor({ permissions: ['inventory.view'] });

    const created = await workflow.create('sales-volume.lines', { name: '库存查看', scope: 'personal', layout: { columnOrder: ['outboundDate', 'warehouseName'], sorts: [] }, filters: { warehouseId: 'WH-1', shopId: '__unlinked__' } }, inventoryViewer);

    expect(created.layout.columnOrder).toEqual(['outboundDate', 'warehouseName']);
    expect(created.filters.shopId).toBe('__unlinked__');
    await expect(workflow.create('sales-volume.lines', { name: '金额越权', scope: 'personal', layout: { columnOrder: ['amountCents'], sorts: [] }, filters: {} }, inventoryViewer))
      .rejects.toMatchObject({ code: 'TABLE_VIEW_COLUMN_FORBIDDEN' });
  });

  it('stores an explicit built-in task preset as the personal default', async () => {
    const state = fakeRepository();
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async () => undefined });

    const selected = await workflow.setPreferred('products.main', 'task.source-trace', actor());

    expect(selected.preferredViewId).toBe('task.source-trace');
    expect(selected.preferredSource).toBe('personal');
  });

  it('clears a disabled personal default only while its pointer still selects that view', async () => {
    const state = fakeRepository();
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async () => undefined });
    const first = await workflow.create('products.main', { name: '默认视图', scope: 'personal', layout, filters: {}, isDefault: true }, actor());

    await workflow.update('products.main', first.viewId, { version: 1, isDefault: false }, actor());
    expect(await workflow.available('products.main', actor())).toMatchObject({ preferredViewId: null, preferredSource: 'code' });

    const enabled = await workflow.update('products.main', first.viewId, { version: 2, isDefault: true }, actor());
    const second = await workflow.create('products.main', { name: '显式选择', scope: 'personal', layout, filters: {} }, actor());
    await workflow.setPreferred('products.main', second.viewId, actor());
    await workflow.update('products.main', first.viewId, { version: enabled.version, isDefault: false }, actor());

    expect(await workflow.available('products.main', actor())).toMatchObject({ preferredViewId: second.viewId, preferredSource: 'personal' });
  });

  it('rejects inaccessible built-in presets and ignores a stale inaccessible preference', async () => {
    const state = fakeRepository();
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async () => undefined });
    const inventoryViewer = actor({ permissions: ['inventory.view'] });

    await expect(workflow.setPreferred('sales-volume.lines', 'task.amount-review', inventoryViewer))
      .rejects.toMatchObject({ statusCode: 403, code: 'TABLE_VIEW_PERMISSION_DENIED' });
    state.defaults.set('U-1:sales-volume.lines', { viewId: 'task.amount-review', kind: 'built-in' });

    const available = await workflow.available('sales-volume.lines', inventoryViewer);
    expect(available.preferredViewId).toBeNull();
    expect(available.preferredSource).toBe('code');
  });

  it('re-sanitizes shared layouts and filters after field permission changes', async () => {
    const state = fakeRepository();
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async () => undefined });
    const admin = actor({ roleId: 'system_admin', permissions: ['outbound.view', 'sales.view'] });
    await workflow.create('sales-volume.lines', {
      name: '金额核对', scope: 'system',
      layout: { columnOrder: ['outboundDate', 'amountCents'], sorts: [{ field: 'amountCents', direction: 'desc' }] },
      filters: { amountIssue: 'missing', warehouseId: 'WH-1' }
    }, admin);

    const inventoryOnly = await workflow.available('sales-volume.lines', actor({ permissions: ['inventory.view'] }));

    expect(inventoryOnly.views[0]?.layout.columnOrder).toEqual(['outboundDate']);
    expect(inventoryOnly.views[0]?.layout.sorts).toEqual([]);
    expect(inventoryOnly.views[0]?.filters).toEqual({ warehouseId: 'WH-1' });
  });

  it('accepts the complete content table filter state and rejects nested date payloads', async () => {
    const state = fakeRepository();
    const workflow = createTableViewWorkflow({ repository: state.repository, audit: async () => undefined });
    const contentActor = actor({ permissions: ['content.view'] });
    const filters = {
      search: '', accountIds: [], accountGroupIds: [], creatorIds: [], ownerIds: ['王负责人'], productIds: [], scenes: [], labels: [],
      ownerships: ['self_operated'], reviewStatuses: ['pending'], promotionStatuses: ['none'], sources: ['douyin_open'],
      identityStatus: 'unmatched', dateRange: { from: '2026-08-01', to: '2026-08-31' }, groupBy: 'product'
    };

    const created = await workflow.create('content.videos.multidimensional', { name: '内容日常', scope: 'personal', layout: { columnOrder: ['title', 'accountName'], sorts: [] }, filters }, contentActor);
    expect(created.filters).toEqual(filters);
    await expect(workflow.create('content.videos.multidimensional', {
      name: '嵌套越界', scope: 'personal', layout: { columnOrder: ['title'], sorts: [] }, filters: { ...filters, dateRange: { from: '2026-08-01', to: '2026-08-31', privatePayload: 'secret' } }
    }, contentActor)).rejects.toMatchObject({ code: 'INVALID_TABLE_VIEW_FILTER' });
  });
});
