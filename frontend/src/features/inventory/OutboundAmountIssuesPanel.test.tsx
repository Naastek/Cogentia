import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OutboundAmountIssuesPanel } from './OutboundAmountIssuesPanel';

const get=vi.hoisted(()=>vi.fn());
vi.mock('../../api/services/outboundCoverage',()=>({getOutboundAmountIssues:get}));
const row={id:'L1',outboundDate:'2026-09-01',quantity:2,amountStatus:'package_shared',packageId:'group',warehouse:{id:'W',name:'本地验收仓'},goods:{id:'G',name:'本地验收货品'},importedAmountCents:null,amountIssueMessage:'包裹共享，不是缺少金额',packagePeerCount:2,packagePeersTruncated:false,packagePeers:[{id:'L2',outboundDate:'2026-09-02',quantity:1,warehouse:{id:'W',name:'本地验收仓'},goods:{id:'G2',name:'关联货品'},selected:false}]};
const response={data:{data:{rows:[row],pagination:{total:51,page:1,hasMore:true}},dataRevision:'revision-1'}};
beforeEach(()=>{vi.clearAllMocks();get.mockResolvedValue(response);});
describe('outbound amount diagnostics',()=>{
  it('keeps the data revision while paging and shows cross-day package context',async()=>{
    render(<OutboundAmountIssuesPanel filters={{dateFrom:'2026-09-01',dateTo:'2026-09-01',warehouseId:'W'}} reloadToken={0}/>);
    fireEvent.click(screen.getByRole('button',{name:'查看金额冲突与未分配'}));
    fireEvent.click(await screen.findByRole('button',{name:'下一页'}));
    await waitFor(()=>expect(get.mock.calls.some(([query])=>query.get('page')==='2'&&query.get('dataRevision')==='revision-1')).toBe(true));
    fireEvent.click(await screen.findByText('本地验收货品'));
    await screen.findByText('包裹共享，不是缺少金额');
    expect(screen.getByText(/2026-09-02.*关联货品.*筛选外/)).toBeInTheDocument();
  });
  it('applies product filters and reloads when the selected product changes',async()=>{
    const view=render(<OutboundAmountIssuesPanel filters={{dateFrom:'2026-09-01',dateTo:'2026-09-01',productId:'P1'}} reloadToken={0}/>);
    fireEvent.click(screen.getByRole('button',{name:'查看金额冲突与未分配'}));
    await waitFor(()=>expect(get.mock.lastCall?.[0].get('productId')).toBe('P1'));
    view.rerender(<OutboundAmountIssuesPanel filters={{dateFrom:'2026-09-01',dateTo:'2026-09-01',productId:'P2'}} reloadToken={0}/>);
    await waitFor(()=>expect(get.mock.lastCall?.[0].get('productId')).toBe('P2'));
  });
  it('filters products across all pages and disables misleading page-only column filters',async()=>{
    render(<OutboundAmountIssuesPanel filters={{dateFrom:'2026-09-01',dateTo:'2026-09-01'}} products={[{id:'P2',name:'测试产品二'}]} reloadToken={0}/>);
    fireEvent.click(screen.getByRole('button',{name:'查看金额冲突与未分配'}));
    await screen.findByText('本地验收货品');
    expect(screen.queryByRole('button',{name:'货品筛选'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox',{name:'金额异常产品筛选'}));
    fireEvent.click(screen.getByRole('option',{name:'测试产品二'}));
    await waitFor(()=>expect(get.mock.lastCall?.[0].get('productId')).toBe('P2'));
    expect(get.mock.lastCall?.[0].get('page')).toBe('1');
  });
  it('does not display an empty result when fetching fails, and restarts paging on retry',async()=>{
    get.mockRejectedValueOnce(new Error('revision changed')).mockResolvedValue(response);
    render(<OutboundAmountIssuesPanel filters={{dateFrom:'2026-09-01',dateTo:'2026-09-01'}} reloadToken={0}/>);
    fireEvent.click(screen.getByRole('button',{name:'查看金额冲突与未分配'}));
    fireEvent.click(await screen.findByRole('button',{name:'从第一页重新读取'}));
    await screen.findByText('本地验收货品');
    expect(get.mock.lastCall?.[0].get('page')).toBe('1');
    expect(get.mock.lastCall?.[0].has('dataRevision')).toBe(false);
  });
});
