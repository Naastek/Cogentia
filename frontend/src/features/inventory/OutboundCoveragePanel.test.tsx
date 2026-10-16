import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OutboundCoveragePanel } from './OutboundCoveragePanel';
import type { OutboundCoverageDay } from '../../api/services/outboundCoverage';

const api=vi.hoisted(()=>({get:vi.fn(),save:vi.fn(),confirm:vi.fn()}));
vi.mock('../../api/services/outboundCoverage',()=>({getOutboundCoverageDay:api.get,saveOutboundCoverageDay:api.save,confirmOutboundCoverageDay:api.confirm}));
const day:OutboundCoverageDay={businessDate:'2026-09-01',version:1,plan:{warehouseIds:['W'],timeZone:'Asia/Shanghai',cutoffLocal:'2026-09-02T09:00',cutoffAt:'2026-09-02T01:00:00Z'},warehouses:[{id:'W',name:'本地验收仓'}],expected:[{warehouseId:'W',warehouseName:'本地验收仓',lineCount:0,sourceToken:'a'.repeat(64),state:'unverified',outcome:null,confirmedAt:null}],unexpectedWarehouseIds:[],sourcePending:false,deadlinePassed:true,verified:false};
beforeEach(()=>{vi.clearAllMocks();api.get.mockResolvedValue({data:day});api.confirm.mockResolvedValue({data:day});});
describe('daily outbound coverage workspace',()=>{
  it('requires explicit zero acknowledgement, and sends the displayed version and source token',async()=>{
    render(<OutboundCoveragePanel date="2026-09-01" canManage reloadToken={0}/>);
    fireEvent.click(screen.getByRole('button',{name:'查看覆盖核验'}));
    const confirm=await screen.findByRole('button',{name:'确认零出库'});
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox',{name:'已独立核实该仓库当日确实零出库'}));
    fireEvent.click(confirm);
    await waitFor(()=>expect(api.confirm).toHaveBeenCalledWith('2026-09-01',{expectedVersion:1,warehouseId:'W',sourceToken:'a'.repeat(64),outcome:'zero',confirmed:true}));
  });
  it('shows read-only evidence without management actions',async()=>{
    render(<OutboundCoveragePanel date="2026-09-01" canManage={false} reloadToken={0}/>);
    fireEvent.click(screen.getByRole('button',{name:'查看覆盖核验'}));
    await screen.findByText(/本地验收仓 · 已观察/);
    expect(screen.queryByRole('button',{name:'确认零出库'})).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'保存应到范围'})).not.toBeInTheDocument();
  });
  it('ignores stale date responses and offers a retry after a failed read',async()=>{
    let resolveOld:(result:unknown)=>void=()=>{};
    api.get.mockImplementationOnce(()=>new Promise(resolve=>{resolveOld=resolve;})).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({data:{...day,businessDate:'2026-09-02'}});
    const view=render(<OutboundCoveragePanel date="2026-09-01" canManage reloadToken={0}/>);
    view.rerender(<OutboundCoveragePanel date="2026-09-02" canManage reloadToken={0}/>);
    fireEvent.click(screen.getByRole('button',{name:'查看覆盖核验'}));
    await screen.findByText('核验记录加载失败');
    await act(async()=>resolveOld({data:{...day,verified:true}}));
    expect(screen.queryByText('当日覆盖已核验')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'重试'}));
    await screen.findByRole('button',{name:'确认零出库'});
    expect(api.get).toHaveBeenLastCalledWith('2026-09-02');
  });
});
