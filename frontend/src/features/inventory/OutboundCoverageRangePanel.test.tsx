import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OutboundCoverageRangePanel } from './OutboundCoverageRangePanel';
const get=vi.hoisted(()=>vi.fn());
vi.mock('../../api/services/outboundCoverage',()=>({getOutboundCoverageRange:get}));
vi.mock('./OutboundCoveragePanel',()=>({OutboundCoveragePanel:({date,onSaved}:{date:string;onSaved:()=>void})=><section><p>当前核验日 {date}</p><input aria-label="详情上下文"/><button onClick={onSaved}>保存当前核验</button></section>}));
const day={version:0,plan:null,expected:[],verified:false,reasonCodes:['plan_missing']};
const range={from:'2026-09-01',to:'2026-09-02',days:[{...day,businessDate:'2026-09-01'},{...day,businessDate:'2026-09-02'}],warehouses:[],defaultWarehouseIds:[],catalogToken:'a'.repeat(64),verified:false};
describe('coverage range gaps',()=>{
  it('preserves the selected detail instance while refreshing after a save',async()=>{
    get.mockResolvedValueOnce({data:range}).mockImplementationOnce(()=>new Promise(()=>{}));
    render(<OutboundCoverageRangePanel from={range.from} to={range.to} canManage reloadToken={0}/>);
    fireEvent.click(screen.getByRole('button',{name:'查看逐日缺口'}));
    fireEvent.click(await screen.findByRole('button',{name:'选择 2026-09-02 核验'}));
    fireEvent.change(screen.getByLabelText('详情上下文'),{target:{value:'保持详情打开'}});
    fireEvent.click(screen.getByRole('button',{name:'保存当前核验'}));
    await screen.findByText('正在读取逐日缺口…');
    expect(screen.getByText('当前核验日 2026-09-02')).toBeInTheDocument();
    expect(screen.getByLabelText('详情上下文')).toHaveValue('保持详情打开');
  });
  it('shows unknown planned counts and no management action for a reader',async()=>{
    get.mockResolvedValue({data:range});render(<OutboundCoverageRangePanel from={range.from} to={range.to} canManage={false} reloadToken={0}/>);
    fireEvent.click(screen.getByRole('button',{name:'查看逐日缺口'}));
    expect(await screen.findAllByText(/应到仓库数未知/)).toHaveLength(2);
    expect(screen.queryByRole('button',{name:'预览逐日计划'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'选择 2026-09-02 核验'}));
    expect(screen.getByText('当前核验日 2026-09-02')).toBeInTheDocument();
  });
  it('ignores stale success and keeps read failures distinct from empty coverage',async()=>{
    let resolveOld:(value:unknown)=>void=()=>{};
    get.mockImplementationOnce(()=>new Promise(resolve=>{resolveOld=resolve;})).mockRejectedValueOnce(new Error('offline'));
    const view=render(<OutboundCoverageRangePanel from={range.from} to={range.to} canManage={false} reloadToken={0}/>);
    view.rerender(<OutboundCoverageRangePanel from="2026-09-03" to="2026-09-04" canManage={false} reloadToken={0}/>);
    fireEvent.click(screen.getByRole('button',{name:'查看逐日缺口'}));await screen.findByText('逐日缺口读取失败');
    await act(async()=>resolveOld({data:{...range,verified:true}}));
    expect(screen.queryByText('区间逐日覆盖已核验')).not.toBeInTheDocument();
    expect(screen.getByText('逐日缺口读取失败')).toBeInTheDocument();
  });
});
