import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OutboundCoverageBatchEditor } from './OutboundCoverageBatchEditor';
const api=vi.hoisted(()=>({preview:vi.fn(),save:vi.fn()}));
vi.mock('../../api/services/outboundCoverage',()=>({previewOutboundCoveragePlans:api.preview,saveOutboundCoveragePlans:api.save}));
const warehouses=[{id:'W',name:'合成启用仓',status:'启用'},{id:'OFF',name:'合成停用仓',status:'停用'}];
const preview={from:'2026-09-01',to:'2026-09-02',warehouseIds:['W'],timeZone:'Asia/Shanghai',cutoffTime:'09:00',catalogToken:'c'.repeat(64),warehouses,expectedVersions:{'2026-09-01':1,'2026-09-02':0},days:[{businessDate:'2026-09-01',cutoffLocal:'2026-09-02T09:00',cutoffAt:'2026-09-02T01:00:00Z'},{businessDate:'2026-09-02',cutoffLocal:'2026-09-03T09:00',cutoffAt:'2026-09-03T01:00:00Z'}]};
beforeEach(()=>{vi.clearAllMocks();api.preview.mockResolvedValue({data:preview});api.save.mockResolvedValue({data:{}});});
describe('coverage interval planning',()=>{
  it('requires preview and explicit acknowledgement, and saves the displayed versions and catalog',async()=>{
    const saved=vi.fn();render(<OutboundCoverageBatchEditor from={preview.from} to={preview.to} warehouses={warehouses} defaultWarehouseIds={['W']} onSaved={saved}/>);
    expect(screen.queryByRole('button',{name:'保存区间计划'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'预览逐日计划'}));
    const save=await screen.findByRole('button',{name:'保存区间计划'});expect(save).toBeDisabled();
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox',{name:'我已核对区间内每一天的完整应到范围与截止规则'}));fireEvent.click(save);
    await waitFor(()=>expect(api.save).toHaveBeenCalledWith({from:preview.from,to:preview.to,warehouseIds:['W'],timeZone:'Asia/Shanghai',cutoffTime:'09:00',expectedVersions:preview.expectedVersions,catalogToken:preview.catalogToken,scopeConfirmed:true}));
    await waitFor(()=>expect(saved).toHaveBeenCalledOnce());
  });
  it('invalidates preview and acknowledgement when the draft changes',async()=>{
    render(<OutboundCoverageBatchEditor from={preview.from} to={preview.to} warehouses={warehouses} defaultWarehouseIds={['W']} onSaved={()=>{}}/>);
    fireEvent.click(screen.getByRole('button',{name:'预览逐日计划'}));
    fireEvent.click(await screen.findByRole('checkbox',{name:'我已核对区间内每一天的完整应到范围与截止规则'}));
    fireEvent.change(screen.getByRole('textbox',{name:'区间时区'}),{target:{value:'UTC'}});
    expect(screen.queryByRole('button',{name:'保存区间计划'})).not.toBeInTheDocument();expect(api.save).not.toHaveBeenCalled();
  });
});
