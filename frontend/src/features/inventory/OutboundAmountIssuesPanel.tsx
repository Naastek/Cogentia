import { useEffect, useRef, useState } from 'react';
import { Button, DataTable, DetailDrawer, ErrorState, LoadingState, SectionHeader, Select } from '@ds';
import type { Column } from '@ds';
import { getOutboundAmountIssues, type OutboundAmountIssue } from '../../api/services/outboundCoverage';
import type { OutboundDashboardFilters, OutboundDashboardFilterOption } from '../../api/services/outbound';

const labels:Record<string,string>={missing:'缺少金额',conflict:'金额冲突',package_shared:'包裹共享，未按行分配',unallocated:'筛选未覆盖整包，未分配',included:'已计入'};
const columns:Column<OutboundAmountIssue>[]=[
  {key:'outboundDate',title:'出库日期',type:'date',width:130},
  {key:'warehouse',title:'仓库',render:row=>row.warehouse.name},
  {key:'goods',title:'货品',render:row=>row.goods?.name??'未关联货品'},
  {key:'quantity',title:'数量',type:'quantity',width:100},
  {key:'amountStatus',title:'金额状态',render:row=>row.amountIssueType==='missing_identity'?'包裹标识不完整':labels[row.amountStatus]??row.amountStatus}
];
export function OutboundAmountIssuesPanel({filters,reloadToken,products=[]}:{filters:OutboundDashboardFilters;reloadToken:number;products?:OutboundDashboardFilterOption[]}) {
  const [open,setOpen]=useState(false),[status,setStatus]=useState('any'),[page,setPage]=useState(1),[retry,setRetry]=useState(0);
  const [resource,setResource]=useState<{loading:boolean;error:boolean;rows:OutboundAmountIssue[];hasMore:boolean;total:number}>({loading:false,error:false,rows:[],hasMore:false,total:0});
  const [selected,setSelected]=useState<OutboundAmountIssue|null>(null);
  const revision=useRef('');
  const [productId,setProductId]=useState(filters.productId??'');
  useEffect(()=>setProductId(filters.productId??''),[filters.productId]);
  const scope=JSON.stringify({dateFrom:filters.dateFrom,dateTo:filters.dateTo,warehouseId:filters.warehouseId,shopId:filters.shopId,goodsId:filters.salesUnitId,productId});
  useEffect(()=>{setPage(1);revision.current='';setSelected(null);},[scope,status,reloadToken]);
  useEffect(()=>{
    if(!open)return;
    let active=true;
    const query=new URLSearchParams();
    for(const [key,value] of Object.entries(JSON.parse(scope) as Record<string,string>))if(value)query.set(key,value);
    query.set('amountStatus',status);query.set('page',String(page));query.set('pageSize','50');
    if(page>1&&revision.current)query.set('dataRevision',revision.current);
    setResource({loading:true,error:false,rows:[],hasMore:false,total:0});
    getOutboundAmountIssues(query).then(({data})=>{
      if(!active)return;
      revision.current=data.dataRevision;
      setResource({loading:false,error:false,rows:data.data.rows,hasMore:data.data.pagination.hasMore,total:data.data.pagination.total});
    }).catch(()=>{if(active)setResource({loading:false,error:true,rows:[],hasMore:false,total:0});});
    return()=>{active=false;};
  },[scope,status,page,retry,open,reloadToken]);
  return <section aria-label="金额异常核对">
    <Button variant="ghost" onClick={()=>{setPage(1);revision.current='';setSelected(null);setOpen(true);}}>查看金额冲突与未分配</Button>
    <DetailDrawer open={open} onClose={()=>setOpen(false)} title="金额异常核对" width="xl">
      <SectionHeader title="当前筛选的金额状态" description="共享包裹行不是缺失金额；包裹总额可能完整，但不能按货品拆分。相关行保留同月包裹上下文。"/>
      <Select ariaLabel="金额异常产品筛选" value={productId} onValueChange={setProductId} options={[{value:'',label:'全部产品'},...products.map(product=>({value:product.id,label:product.name}))]}/>
      <Select ariaLabel="金额状态筛选" value={status} onValueChange={setStatus} options={[
        {value:'any',label:'全部待核对'},{value:'conflict',label:'冲突'},{value:'missing',label:'缺少金额'},{value:'unallocated',label:'未分配（含包裹共享）'}
      ]}/>
      {resource.loading?<LoadingState label="正在读取金额异常"/>:resource.error?<ErrorState title="金额异常读取失败或数据已更新" actions={<Button onClick={()=>{setPage(1);revision.current='';setRetry(value=>value+1);}}>从第一页重新读取</Button>}/>:<>
        <DataTable manualFiltering="all" preferenceKey="sales-volume.amount-diagnostics" columns={columns} rows={resource.rows} rowKey="id" onRowClick={setSelected} rowActivationDescription={row=>`查看${row.goods?.name??'出库行'}的金额原因`} rowActivationHasPopup="dialog" emptyState={{title:"当前筛选没有此类金额异常"}}/>
        <p>共 {resource.total} 行 · 第 {page} 页</p><Button variant="ghost" disabled={page===1} onClick={()=>setPage(value=>value-1)}>上一页</Button><Button variant="ghost" disabled={!resource.hasMore} onClick={()=>setPage(value=>value+1)}>下一页</Button>
      </>}
    </DetailDrawer>
    <DetailDrawer open={Boolean(selected)&&open} onClose={()=>setSelected(null)} title="金额原因与关联行" width="lg">
      {selected?<><p>{selected.amountIssueMessage??labels[selected.amountStatus]}</p>
        <p>关联行共 {selected.packagePeerCount} 条{selected.packagePeersTruncated?"（此处仅展示前 100 条）":""}；跨日或当前筛选外的行仍参与包裹核对。</p>
        {selected.packagePeers.map(peer=><p key={peer.id}>{peer.outboundDate} · {peer.warehouse.name} · {peer.goods?.name??'未关联货品'} · 数量 {peer.quantity} · {peer.selected?'筛选内':'筛选外'}</p>)}
      </>:null}
    </DetailDrawer>
  </section>;
}
