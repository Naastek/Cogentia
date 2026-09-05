import { afterEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../client';
import { createTableView, deleteTableView, listTableViews, setPreferredTableView, updateTableView } from './tableViews';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('table views API service', () => {
  it('encodes stable table and view identifiers and sends concurrency versions', async () => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = [];
    globalThis.fetch = (async (input, init) => {
      calls.push([input, init]);
      return new Response(JSON.stringify({ data: {} }), { headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const layout = { columnOrder: ['name'], sorts: [] };

    await listTableViews('products/main');
    await createTableView('products/main', { name: '日常处理', scope: 'personal', layout, filters: { status: 'active' } });
    await updateTableView('products/main', 'view/one', { version: 3, layout });
    await deleteTableView('products/main', 'view/one', 4);
    await setPreferredTableView('products/main', 'view/one');

    expect(calls.map(([url]) => String(url))).toEqual([
      'http://127.0.0.1:8787/api/table-views/products%2Fmain',
      'http://127.0.0.1:8787/api/table-views/products%2Fmain',
      'http://127.0.0.1:8787/api/table-views/products%2Fmain/view%2Fone',
      'http://127.0.0.1:8787/api/table-views/products%2Fmain/view%2Fone?version=4',
      'http://127.0.0.1:8787/api/table-views/products%2Fmain/preferred'
    ]);
    expect(JSON.parse(String(calls[2]?.[1]?.body))).toMatchObject({ version: 3 });
  });
});
