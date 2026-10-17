import { useEffect, useRef, useState } from 'react';
import { Button, ContextNote, ErrorState, LoadingState, SectionHeader } from '@ds';
import { getOutboundCoverageHistory, type CoverageHistory } from '../../api/services/outboundCoverage';

export function OutboundCoverageHistory({date}:{date:string}) {
  const [resource,setResource]=useState<{loading:boolean;error:boolean;data:CoverageHistory|null}>({loading:false,error:false,data:null});
  const request=useRef(0);
  useEffect(()=>()=>{request.current++;},[date]);
  async function load(beforeVersion?:number) {
    const current=++request.current;setResource(old=>({...old,loading:true,error:false}));
    try {
      const {data}=await getOutboundCoverageHistory(date,beforeVersion);
      if(current===request.current)setResource(old=>({loading:false,error:false,data:{...data,versions:beforeVersion?[...(old.data?.versions??[]),...data.versions]:data.versions}}));
    } catch {if(current===request.current)setResource(old=>({...old,loading:false,error:true}));}
  }
  return <section aria-label="覆盖计划历史">
    <SectionHeader title="计划历史" description="快照记录配置当时的仓库资料，不证明仓库在业务日的启停状态。历史确认不等于当前来源已核验。"/>
    {!resource.data&&!resource.loading?<Button onClick={()=>void load()}>读取计划历史</Button>:null}
    {resource.loading?<LoadingState label="正在读取计划历史"/>:null}
    {resource.error?<ErrorState title="计划历史读取失败" actions={<Button onClick={()=>void load(resource.data?.nextBeforeVersion??undefined)}>重试历史</Button>}/>:null}
    {resource.data?.versions.length===0?<p>尚无已保存的计划版本。</p>:null}
    {resource.data?.versions.map(row=><ContextNote key={row.version} title={`版本 ${row.version} · ${row.createdAt}`}>
      <p>截止：{row.plan.cutoffLocal.replace('T',' ')}（{row.plan.timeZone}）</p>
      <p>{row.plan.warehouseSnapshots?.map(warehouse=>`${warehouse.name}（配置时${warehouse.status}）`).join('、')??`旧计划未保存名称与状态快照；仓库标识：${row.plan.warehouseIds.join('、')}`}</p>
      <p>保存的确认记录 {row.confirmations.length} 条；不沿用为新版本确认。</p>
    </ContextNote>)}
    {resource.data?.nextBeforeVersion&&!resource.loading?<Button onClick={()=>void load(resource.data!.nextBeforeVersion!)}>读取更早版本</Button>:null}
  </section>;
}
