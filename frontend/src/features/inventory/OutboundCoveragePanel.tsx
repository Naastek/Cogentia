import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Checkbox, ContextNote, DatePicker, DetailDrawer, Disclosure, ErrorState, FeedbackNotice, FormField, Input, LoadingState, MultiSelect, SectionHeader, notification } from '@ds';
import { notifyApiError } from '../../app/feedbackAdapter';
import { confirmOutboundCoverageDay, getOutboundCoverageDay, saveOutboundCoverageDay, type OutboundCoverageDay } from '../../api/services/outboundCoverage';

import { OutboundCoverageHistory } from './OutboundCoverageHistory';
import { OutboundCoverageBatchEditor } from './OutboundCoverageBatchEditor';
import { coverageReasonLabels, coverageReceiptLabel } from './outboundCoveragePresentation';

const labels:Record<string,string>={before_cutoff:'未到截止时间',source_pending:'来源处理中或状态异常',unverified:'待核验',source_changed:'来源已变化，须重新核验',verified:'已核验'};

export function OutboundCoveragePanel({date,canManage,reloadToken,onSaved}:{date:string;canManage:boolean;reloadToken:number;onSaved?:()=>void}) {
  const [open,setOpen]=useState(false);
  const [version,setVersion]=useState(0);
  const [resource,setResource]=useState<{loading:boolean;error:boolean;data:OutboundCoverageDay|null}>({loading:true,error:false,data:null});
  const [warehouseIds,setWarehouseIds]=useState<string[]>([]);
  const [timeZone,setTimeZone]=useState('Asia/Shanghai');
  const [cutoffDate,setCutoffDate]=useState('');
  const [cutoffTime,setCutoffTime]=useState('09:00');
  const [scopeConfirmed,setScopeConfirmed]=useState(false);
  const [acknowledged,setAcknowledged]=useState<string[]>([]);
  const [saving,setSaving]=useState(false);
  const request=useRef(0);
  const invalidate=useCallback(()=>{request.current++;},[]);
  useEffect(()=>{
    const current=++request.current;
    setResource({loading:true,error:false,data:null});setAcknowledged([]);setScopeConfirmed(false);
    getOutboundCoverageDay(date).then(({data})=>{
      if(current!==request.current)return;
      setResource({loading:false,error:false,data});setWarehouseIds(data.plan?.warehouseIds??data.defaultWarehouseIds);
      setTimeZone(data.plan?.timeZone??'Asia/Shanghai');
      setCutoffDate(data.plan?.cutoffLocal.slice(0,10)??new Date(Date.parse(date)+86400000).toISOString().slice(0,10));
      setCutoffTime(data.plan?.cutoffLocal.slice(11,16)??'09:00');
    }).catch(()=>{if(current===request.current)setResource({loading:false,error:true,data:null});});
    return invalidate;
  },[date,version,reloadToken,invalidate]);
  async function write(work:()=>Promise<unknown>) {
    const current=request.current;setSaving(true);
    try {await work();if(current===request.current){notification.success('覆盖核验已保存');setVersion(value=>value+1);onSaved?.();}}
    catch(error){if(current===request.current){notifyApiError(error);setVersion(value=>value+1);}}
    finally{setSaving(false);}
  }
  const data=resource.data;
  return <section aria-label="出库覆盖核验">
    <ContextNote tone={data?.verified?'neutral':'caution'} title={data?.verified?'当日覆盖已核验':'覆盖未核验'}>
      {resource.loading?'正在读取覆盖状态…':resource.error?'覆盖状态读取失败，请重试。':data?.verified?'应到仓库已逐项核验；金额完整性仍须单独检查。':'已观察到的导入数据不代表应到齐全，无记录不代表零出库。'}
      {!resource.loading&&!resource.error&&data?<p>{data.plan?`应到 ${data.expected.length} 仓；已核验 ${data.expected.filter(row=>row.state==='verified').length} 仓。`:'应到范围未知。'}{data.reasonCodes.filter(code=>data.plan||code!=='plan_missing').map(code=>coverageReasonLabels[code]??code).join('；')}</p>:null}
      <Button onClick={()=>setOpen(true)} variant="ghost">查看覆盖核验</Button>
    </ContextNote>
    <DetailDrawer open={open} onClose={()=>{if(!saving)setOpen(false);}} title="当日出库覆盖核验" subtitle={date} width="lg">
      {resource.loading?<LoadingState label="正在读取核验记录"/>:resource.error?<ErrorState title="核验记录加载失败" actions={<Button onClick={()=>setVersion(value=>value+1)}>重试</Button>}/>:data?<>
        <SectionHeader title="应到范围与截止规则" description="应到范围须依据实际业务确认，不能从已导入仓库自动推定。修改范围会使旧核验失效。"/>
        {!data.plan?<ContextNote tone="caution" title="草稿按当前启用仓库预选">当前状态不能证明历史应到范围，保存前请核实业务日、时区和截止规则。</ContextNote>:null}
        {data.snapshotAvailability==='legacy_missing'?<ContextNote tone="caution" title="旧计划缺少仓库资料快照">名称来自当前仓库目录，不能视为业务日的历史名称或启停状态。</ContextNote>:null}
        {data.catalogChanged?<ContextNote tone="caution" title="仓库目录已变化">当前资料与配置时不同；已有计划没有自动增删仓库，请核实适用日期。</ContextNote>:null}
        <FormField label="应到仓库"><MultiSelect ariaLabel="应到仓库" disabled={!canManage||saving} value={warehouseIds} onValueChange={value=>{setWarehouseIds(value);setScopeConfirmed(false);}} options={data.warehouses.map(row=>({value:row.id,label:`${row.name}（当前${row.status}）`}))}/></FormField>
        <FormField label="时区"><Input aria-label="时区" value={timeZone} disabled={!canManage||saving} onChange={event=>{setTimeZone(event.target.value);setScopeConfirmed(false);}}/></FormField>
        <FormField label="截止日期"><DatePicker ariaLabel="截止日期" value={cutoffDate} disabled={!canManage||saving} onValueChange={value=>{setCutoffDate(value);setScopeConfirmed(false);}}/></FormField>
        <FormField label="截止时间"><DatePicker mode="time" ariaLabel="截止时间" value={cutoffTime} disabled={!canManage||saving} onValueChange={value=>{setCutoffTime(value);setScopeConfirmed(false);}}/></FormField>
        {canManage?<><Checkbox checked={scopeConfirmed} disabled={saving} onChange={event=>setScopeConfirmed(event.target.checked)} label="我已核对，这是该业务日完整的应到仓库范围"/>
          <Button disabled={saving||!scopeConfirmed||warehouseIds.length===0} onClick={()=>void write(()=>saveOutboundCoverageDay(date,{expectedVersion:data.version,warehouseIds,timeZone,cutoffLocal:`${cutoffDate}T${cutoffTime}`,scopeConfirmed:true,catalogToken:data.catalogToken}))}>保存应到范围</Button></>:null}
        {data.sourcePending?<FeedbackNotice tone="warning" title="来源尚未稳定">存在处理中的批次或状态异常，暂不能确认全仓覆盖。</FeedbackNotice>:null}
        {data.unexpectedWarehouseIds.length?<FeedbackNotice tone="warning" title="应到范围外有出库记录">请核对实际范围，不能忽略范围外记录后宣布全仓到齐。</FeedbackNotice>:null}
        <SectionHeader title="逐仓核验" description="到截止时间后，核对来源是否完整，再确认到齐；零出库也必须明确核实。"/>
        {data.expected.length===0?<p>尚未建立应到范围。</p>:data.expected.map(row=><section key={row.warehouseId} aria-label={`${row.warehouseName}核验`}>
          <p>{row.warehouseName}：已观察 {row.lineCount} 行；{labels[row.state]??row.state}</p>
          <p>{coverageReceiptLabel(row)}{row.warehouseNameSource==='configuration_snapshot'?`；名称与状态为配置时快照（${row.warehouseStatus}）`:'；名称为当前资料，历史快照缺失'}</p>
          {canManage&&row.state!=='verified'?<>
            <Checkbox disabled={saving||!data.deadlinePassed||data.sourcePending} checked={acknowledged.includes(row.warehouseId)} label={row.lineCount?'已独立核实该仓库当日数据全部到齐':'已独立核实该仓库当日确实零出库'} onChange={event=>setAcknowledged(current=>event.target.checked?[...current,row.warehouseId]:current.filter(id=>id!==row.warehouseId))}/>
            <Button disabled={saving||!acknowledged.includes(row.warehouseId)||!data.deadlinePassed||data.sourcePending} onClick={()=>void write(()=>confirmOutboundCoverageDay(date,{expectedVersion:data.version,warehouseId:row.warehouseId,sourceToken:row.sourceToken,outcome:row.lineCount?'complete':'zero',confirmed:true}))}>{row.lineCount?'确认到齐':'确认零出库'}</Button>
          </>:null}
        </section>)}
        <OutboundCoverageHistory key={`history:${date}:${version}`} date={date}/>
        {canManage?<Disclosure title="设置多个业务日的应到范围"><OutboundCoverageBatchEditor key={`batch:${date}:${version}`} from={date} to={date} warehouses={data.warehouses} defaultWarehouseIds={data.defaultWarehouseIds} onSaved={()=>{setVersion(value=>value+1);onSaved?.();}}/></Disclosure>:null}
      </>:null}
    </DetailDrawer>
  </section>;
}
