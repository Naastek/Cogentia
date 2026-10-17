import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, ContextNote, DatePicker, FormField, Input, MultiSelect, SectionHeader, notification } from '@ds';
import { notifyApiError } from '../../app/feedbackAdapter';
import { previewOutboundCoveragePlans, saveOutboundCoveragePlans, type CoverageBatchInput, type CoveragePreview, type CoverageWarehouse } from '../../api/services/outboundCoverage';

export function OutboundCoverageBatchEditor({from,to,warehouses,defaultWarehouseIds,onSaved}:{from:string;to:string;warehouses:CoverageWarehouse[];defaultWarehouseIds:string[];onSaved:()=>void}) {
  const [draft,setDraft]=useState<CoverageBatchInput>({from,to,warehouseIds:defaultWarehouseIds,timeZone:'Asia/Shanghai',cutoffTime:'09:00'});
  const [preview,setPreview]=useState<CoveragePreview|null>(null);
  const [ack,setAck]=useState(false),[pending,setPending]=useState(false);
  const request=useRef(0);
  useEffect(()=>()=>{request.current++;},[]);
  function change(next:Partial<CoverageBatchInput>){request.current++;setDraft(old=>({...old,...next}));setPreview(null);setAck(false);}
  async function run(save:boolean) {
    const current=++request.current;setPending(true);
    try {
      if(save&&preview&&ack){
        await saveOutboundCoveragePlans({...draft,expectedVersions:preview.expectedVersions,catalogToken:preview.catalogToken,scopeConfirmed:true});
        if(current===request.current){notification.success('逐日应到范围已保存，仍需逐仓核验');setPreview(null);setAck(false);onSaved();}
      } else if(!save){
        const {data}=await previewOutboundCoveragePlans(draft);
        if(current===request.current){setPreview(data);setAck(false);}
      }
    } catch(error){if(current===request.current){notifyApiError(error);setPreview(null);setAck(false);}}
    finally {if(current===request.current)setPending(false);}
  }
  return <section aria-label="区间应到范围设置">
    <SectionHeader title="设置明确日期区间" description="将相同仓库范围应用到区间内每一天；例外日期请逐日调整。保存只创建计划，不自动确认到齐或零出库。"/>
    <ContextNote tone="caution" title="当前启用仓库仅为草稿预选">历史应到范围、时区和次日截止时间都需依据业务核实；默认值不是已确认规则。</ContextNote>
    <FormField label="适用业务日"><DatePicker mode="range" defaultView="exact" ariaLabel="适用业务日" value={{from:draft.from,to:draft.to}} disabled={pending} onValueChange={change}/></FormField>
    <FormField label="区间应到仓库"><MultiSelect ariaLabel="区间应到仓库" value={draft.warehouseIds} disabled={pending} onValueChange={warehouseIds=>change({warehouseIds})} options={warehouses.map(row=>({value:row.id,label:`${row.name}（当前${row.status}）`}))}/></FormField>
    <FormField label="区间时区"><Input aria-label="区间时区" value={draft.timeZone} disabled={pending} onChange={event=>change({timeZone:event.target.value})}/></FormField>
    <FormField label="次日截止时间"><DatePicker mode="time" ariaLabel="次日截止时间" value={draft.cutoffTime} disabled={pending} onValueChange={cutoffTime=>change({cutoffTime})}/></FormField>
    <Button disabled={pending||!draft.warehouseIds.length||!draft.from||!draft.to} onClick={()=>void run(false)}>预览逐日计划</Button>
    {preview?<>
      <ContextNote title={`预览 ${preview.days.length} 个业务日`}>
        <p>{preview.from} 至 {preview.to}；每天 {preview.warehouseIds.length} 个仓库。</p>
        <p>首日截止 {preview.days[0]?.cutoffLocal.replace('T',' ')}；末日截止 {preview.days.at(-1)?.cutoffLocal.replace('T',' ')}（{preview.timeZone}）。</p>
        <p>{Object.values(preview.expectedVersions).filter(version=>version>0).length} 个业务日已有计划；保存将追加新版本并要求重新核验。</p>
      </ContextNote>
      <Checkbox label="我已核对区间内每一天的完整应到范围与截止规则" checked={ack} disabled={pending} onChange={event=>setAck(event.target.checked)}/>
      <Button disabled={pending||!ack} onClick={()=>void run(true)}>保存区间计划</Button>
    </>:null}
  </section>;
}
