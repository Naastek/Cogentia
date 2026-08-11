import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { GoodsCorrectionWorkspace } from './Component';

const originalFetch = globalThis.fetch;

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' }, status });
}

describe('GoodsCorrectionWorkspace', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('keeps product creation as a request without asking sales for a formal product code', async () => {
    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
      calls.push({ method, url, body });
      if (url.endsWith('/master-data-corrections/goods') && method === 'GET') {
        return jsonResponse([{
          taskId: '', persisted: false, goodsId: 'SU-NEW', goodsCode: 'NEW-001', goodsName: '仓库新货品',
          sourceBatchId: 'OBI-001', status: 'blocked',
          components: [{ kind: 'product_request', requestId: 'PCR-EXISTING', requestedName: '待建产品', quantity: 1 }],
          productRequests: [{ requestId: 'PCR-EXISTING', status: 'pending' }],
          createdAt: '2026-08-04', updatedAt: '2026-08-04'
        }]);
      }
      if (url.endsWith('/goods/product-options')) {
        return jsonResponse([{ productId: 'P-OLD', productCode: 'OLD-001', productName: '已有产品', status: '启用' }]);
      }
      if (url.endsWith('/master-data-corrections/goods/SU-NEW') && method === 'PATCH') {
        return jsonResponse({ goodsId: 'SU-NEW', status: 'pending' });
      }
      if (url.endsWith('/master-data-corrections/goods/SU-NEW/product-requests') && method === 'POST') {
        return jsonResponse({ requestId: 'PCR-001', requestedName: body?.requestedName }, 201);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    }) as typeof fetch;

    render(<GoodsCorrectionWorkspace />);
    fireEvent.click(await screen.findByRole('row', { name: /NEW-001/ }));
    fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
    expect(screen.getByText('销量不会丢失')).toBeInTheDocument();
    expect(screen.getAllByText('待校正').length).toBeGreaterThan(0);
    expect(screen.queryByText('待维护')).not.toBeInTheDocument();
    expect(screen.getByText('这里只提交产品创建申请，不生成临时产品编码。')).toBeInTheDocument();
    expect(screen.getByText('产品中心待校正')).toBeInTheDocument();
    expect(screen.queryByText('等待产品经理')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('正式产品编码')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('拟创建产品名称'), { target: { value: '山药米饮单瓶' } });
    fireEvent.click(screen.getByRole('button', { name: '提交产品中心' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.body?.requestedName === '山药米饮单瓶' && !('productCode' in (call.body ?? {})))).toBe(true));
  });

  it('keeps the sales-data queue read-only and sends correction work to the goods center', async () => {
    const onOpenGoodsCenter = vi.fn();
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/master-data-corrections/goods') && method === 'GET') {
        return jsonResponse([{
          taskId: 'MDC-001', persisted: true, goodsId: 'SU-NEW', goodsCode: 'NEW-001', goodsName: '仓库新货品',
          sourceBatchId: 'OBI-001', status: 'blocked', components: [], productRequests: [{ requestId: 'PCR-001', status: 'pending' }],
          createdAt: '2026-08-04', updatedAt: '2026-08-04'
        }]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    }) as typeof fetch;

    render(<GoodsCorrectionWorkspace onOpenGoodsCenter={onOpenGoodsCenter} surface="sales" />);
    expect(await screen.findByText('待校正货品由货品中心处理')).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /NEW-001/ })).toHaveTextContent('待校正');
    expect(screen.getByRole('row', { name: /NEW-001/ })).not.toHaveTextContent('已提交产品中心');
    expect(screen.getByText('产品中心处理中')).toBeInTheDocument();
    expect(screen.queryByText('等待产品经理')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '前往货品中心' })[0]);
    expect(onOpenGoodsCenter).toHaveBeenCalledTimes(1);
  });
});
