import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { getNotifications, resetNotificationsForTests } from '../../design-system';
import { ProductCreationRequestsPanel } from './ProductCreationRequestsPanel';

const originalFetch = globalThis.fetch;

async function expectFloatingNotification(text: string) {
  await waitFor(() => expect(getNotifications().some((notice) => String(notice.message).includes(text))).toBe(true));
}

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' }, status: 200 });
}

describe('ProductCreationRequestsPanel', () => {
  beforeEach(() => {
    resetNotificationsForTests();
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('requires the product manager to assign a formal code before completing the request', async () => {
    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
      calls.push({ method, url, body });
      if (url.endsWith('/master-data-corrections/product-requests') && method === 'GET') {
        return jsonResponse([{ requestId: 'PCR-001', goodsId: 'SU-NEW', goodsCode: 'NEW-001', goodsName: '仓库新货品', requestedName: '山药米饮单瓶', quantity: 1, status: 'pending', requestedBy: '销售助理', createdAt: '2026-08-04' }]);
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          brands: [{ id: 'BR-1', name: '馥植', code: 'FZ', status: '启用' }],
          categories: [{ id: 'CAT-1', name: '饮品', code: 'YP', status: '启用' }],
          specifications: [{ id: 'SPEC-1', name: '单瓶', code: '1B', status: '启用' }],
          lifecycleStages: [{ id: 'LIFE-1', name: '准备上市', code: 'READY', status: '启用' }],
          owners: [{ id: 'U-PM-01', name: '蔡燕', label: 'U-PM-01 / 蔡燕' }], salesUnitOwners: []
        });
      }
      if (url.endsWith('/master-data-corrections/product-requests/PCR-001/complete') && method === 'POST') {
        return jsonResponse({ product: { productCode: body?.productCode }, goodsCorrectionCompleted: true });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    }) as typeof fetch;

    render(<ProductCreationRequestsPanel />);
    expect(await screen.findByRole('button', { name: '待校正产品（1）' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(await screen.findByRole('row', { name: /PCR-001/ }));
    fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
    expect(screen.getByText('需要电商经理重新确认？')).toBeInTheDocument();
    expect(screen.getAllByText('待校正').length).toBeGreaterThan(0);
    expect(screen.queryByText('待维护')).not.toBeInTheDocument();
    expect(screen.getByText('申请编号不是产品编码')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '创建正式产品' }));
    await expectFloatingNotification('请先分配正式产品编码。');
    fireEvent.change(screen.getByLabelText('正式产品编码'), { target: { value: 'FZ-YMSY-001' } });
    fireEvent.click(screen.getByRole('button', { name: '创建正式产品' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.body?.productCode === 'FZ-YMSY-001')).toBe(true));
  });

  it('requires confirmation and deletes a pending product request directly', async () => {
    const calls: Array<{ method: string; url: string }> = [];
    let requests = [{ requestId: 'PCR-DELETE', goodsId: 'SU-NEW', goodsCode: 'NEW-001', goodsName: '仓库新货品', requestedName: '误提交产品', quantity: 1, status: 'pending', requestedBy: '电商经理', createdAt: '2026-08-04' }];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });
      if (url.endsWith('/master-data-corrections/product-requests') && method === 'GET') {
        return jsonResponse(requests);
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          brands: [], categories: [], specifications: [], lifecycleStages: [],
          owners: [], salesUnitOwners: []
        });
      }
      if (url.endsWith('/master-data-corrections/product-requests/PCR-DELETE') && method === 'DELETE') {
        requests = [];
        return jsonResponse({ requestId: 'PCR-DELETE', deleted: true, goodsCorrectionStatus: 'pending' });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    }) as typeof fetch;

    render(<ProductCreationRequestsPanel />);
    fireEvent.click(await screen.findByRole('row', { name: /PCR-DELETE/ }));
    fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
    fireEvent.click(screen.getByRole('button', { name: '删除申请' }));
    const dialog = screen.getByRole('dialog', { name: '删除待校正产品申请' });
    expect(dialog).toHaveTextContent('此操作不可撤销');
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getAllByRole('button', { name: '删除申请' }).at(-1)!);

    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.url.endsWith('/PCR-DELETE'))).toBe(true));
    expect(await screen.findByRole('button', { name: '待校正产品（0）' })).toHaveAttribute('aria-expanded', 'false');
    await expectFloatingNotification('待校正产品申请已删除。');
  });
});
