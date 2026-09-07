import type http from 'node:http';
import { expect as assert } from 'vitest';
import type { Response } from 'supertest';
import request from './request.js';
import { EXTERNAL_MCP_PATH } from '../../src/workflows/integrations/mcpContract.js';

// Frozen pre-migration operation mapping. Business regressions now run through
// the real MCP transport, independently of the production tool catalog.
const tools: Record<string, string> = {
  capabilities: 'cogentia_get_capabilities', users: 'cogentia_list_users',
  products: 'cogentia_list_products', costs: 'cogentia_list_costs', goods: 'cogentia_list_goods',
  'sales-metrics': 'cogentia_get_sales_metrics', inventory: 'cogentia_get_inventory',
  'goods-sales': 'cogentia_get_goods_sales', 'content-facts': 'cogentia_get_content_facts',
  'content-entities': 'cogentia_get_content_entities', 'content-analytics': 'cogentia_get_content_analytics',
  'content-sources': 'cogentia_get_content_sources'
};

/** .expect(status) checks the business status; HTTP/JSON-RPC envelopes are checked here. */
export function mcpRead(app: http.RequestListener, operation: string) {
  const url = new URL(operation, 'http://localhost');
  const name = tools[url.pathname.split('/').at(-1)!];
  if (!name) throw new Error(`Unknown migration baseline operation: ${url.pathname}`);
  const args: Record<string, unknown> = {};
  const addQuery = (query: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(query)) {
      args[key] = ['page', 'pageSize'].includes(key) && /^\d+$/.test(String(value)) ? Number(value) : value;
    }
  };
  addQuery(Object.fromEntries([...new Set(url.searchParams.keys())].map((key) => {
    const values = url.searchParams.getAll(key);
    return [key, values.length === 1 ? values[0] : values];
  })));
  const test = request(app).post(EXTERNAL_MCP_PATH).set('Accept', 'application/json, text/event-stream');
  const checks: Array<(response: Response) => void> = [];
  let execution: Promise<Response> | undefined;
  const execute = () => execution ??= (async () => {
    const response = await test.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    if (response.status === 200) {
      assert(response.body.jsonrpc).toBe('2.0');
      assert(response.body.id).toBe(1);
      assert(response.body.error).toBeUndefined();
      const result = response.body.result;
      assert(result.structuredContent).toBeDefined();
      assert(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
      if (result.isError) {
        assert(result.structuredContent.error.statusCode).toBeGreaterThanOrEqual(400);
        response.status = result.structuredContent.error.statusCode;
      } else {
        assert(result.structuredContent.error).toBeUndefined();
        assert(result.structuredContent.meta.mcpContract).toBeDefined();
      }
      response.body = result.structuredContent;
    } else {
      assert(response.status).toBeGreaterThanOrEqual(400);
      assert(response.body.error).toBeDefined();
    }
    for (const check of checks) check(response);
    return response;
  })();
  const chain = {
    set(header: string, value: string) { void test.set(header, value); return chain; },
    query(query: Record<string, unknown>) { addQuery(query); return chain; },
    expect(check: number | string | ((response: Response) => void), value?: string) {
      checks.push(typeof check === 'function' ? check : typeof check === 'number'
        ? (response) => { assert(response.status, JSON.stringify(response.body.error)).toBe(check); }
        : (response) => { assert(response.headers[check.toLowerCase()]).toBe(value); });
      return chain;
    },
    then<TResult1 = Response, TResult2 = never>(
      fulfilled?: ((value: Response) => TResult1 | PromiseLike<TResult1>) | null,
      rejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) { return execute().then(fulfilled, rejected); }
  };
  return chain;
}
