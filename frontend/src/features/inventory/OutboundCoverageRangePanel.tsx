import { useEffect, useState } from 'react';
import { Button, ContextNote, DetailDrawer, ErrorState, LoadingState, SectionHeader } from '@ds';
import { getOutboundCoverageRange, type OutboundCoverageRange } from '../../api/services/outboundCoverage';
import { OutboundCoveragePanel } from './OutboundCoveragePanel';
import { OutboundCoverageBatchEditor } from './OutboundCoverageBatchEditor';
import { coverageReasonLabels } from './outboundCoveragePresentation';

export function OutboundCoverageRangePanel({from,to,canManage,reloadToken}:{from:string;to:string;canManage:boolean;reloadToken:number}) {
  const [resource,setResource]=useState<{loading:boolean;error:boolean;data:OutboundCoverageRange|null}>({loading:true,error:false,data:null});
  const [version,setVersion]=useState(0),[open,setOpen]=useState(false),[selected,setSelected]=useState(from);
  useEffect(()=>{
    let active=true;setResource({loading:true,error:false,data:null});
    getOutboundCoverageRange(from,to).then(({data})=>{if(active)setResource({loading:false,error:false,data});})
      .catch(()=>{if(active)setResource({loading:false,error:true,data:null});});
    return ()=>{active=false;};
  },[from,to,reloadToken,version]);
  const data=resource.data;
  return <section aria-label="区间出库覆盖核验">
    <ContextNote title={data?.verified?'区间逐日覆盖已核验':'区间覆盖未核验'} tone={data?.verified?'neutral':'caution'}>
      {resource.loading?'正在读取逐日缺口…':resource.error?'逐日缺口读取失败，不能判定覆盖。':`${data?.days.filter(day=>!day.plan).length??0} 天应到范围未知；${data?.days.filter(day=>day.verified).length??0}/${data?.days.length??0} 天覆盖已核验。金额完整性仍单独判定。`}
      <Button onClick={()=>setOpen(true)}>查看逐日缺口</Button>
    </ContextNote>
    <DetailDrawer open={open} onClose={()=>setOpen(false)} title="逐日覆盖缺口" subtitle={`${from} 至 ${to}`} width="lg">
      {resource.loading?<LoadingState label="正在读取逐日缺口"/>:resource.error?<ErrorState title="逐日缺口读取失败" actions={<Button onClick={()=>setVersion(value=>value+1)}>重试逐日缺口</Button>}/>:data?<>
        <SectionHeader title="逐日状态" description="无计划表示应到范围未知；已收到导入不代表已确认到齐。"/>
        {data.days.map(day=><ContextNote key={day.businessDate} title={day.businessDate} tone={day.verified?'neutral':'caution'}>
          <p>{day.plan?`应到 ${day.expected.length} 仓；已核验 ${day.expected.filter(row=>row.state==='verified').length} 仓`:'应到仓库数未知'}{day.reasonCodes.length ? `；${day.reasonCodes.map(code=>coverageReasonLabels[code]??code).join('；')}` : ''}</p>
          <Button onClick={()=>{setSelected(day.businessDate);setOpen(false);}}>选择 {day.businessDate} 核验</Button>
        </ContextNote>)}
        {canManage?<OutboundCoverageBatchEditor key={`${from}:${to}:${version}`} from={from} to={to} warehouses={data.warehouses} defaultWarehouseIds={data.defaultWarehouseIds} onSaved={()=>setVersion(value=>value+1)}/>:null}
      </>:null}
    </DetailDrawer>
    <OutboundCoveragePanel key={selected} date={selected} canManage={canManage} reloadToken={reloadToken+version} onSaved={()=>setVersion(value=>value+1)}/>
  </section>;
}
