import { useEffect, useState } from 'react';
import { Button, ConfirmDialog, ContextNote, DatePicker, DetailDrawer, FeedbackNotice, FilePicker, FormField, Input, LoadingState, MoneyText, Select, StatusBadge, Textarea, formatMoneyAmount } from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { notifyApiError } from '../../app/feedbackAdapter';
import { usePermission } from '../../lib/permission';
import { useUnsavedChangesWarning } from '../../lib/navigation/useUnsavedChangesWarning';
import { approvalRecords, approvalSource, approvalStatus, createSalesApproval, getSalesApproval, previewSalesApproval, refreshSalesApproval, saveSalesApproval, submitSalesApproval, uploadSalesApproval, type SalesApprovalDraft, type SalesApprovalInput, type SalesApprovalPreview, type SalesApprovalStatus } from '../../api/services/salesApproval';
import './SalesApprovalDrawer.css';

const statuses:Record<string,string>={DRAFT:'草稿',UPLOADING:'正在上传',SUBMITTING:'正在提交',UNKNOWN:'提交结果待确认',PENDING:'审批中',APPROVED:'已通过',REJECTED:'已拒绝',CANCELED:'已撤销',DELETED:'飞书已删除'};
const tone=(status:string)=>status==='APPROVED'?'success':['REJECTED','UNKNOWN'].includes(status)?'warning':'neutral';
function initialInput(month:string):SalesApprovalInput {
  const [year,number]=month.split('-').map(Number);
  const end=new Date(year!,number!,0).getDate();
  return {description:'',paymentMethod:'',rows:[{platform:'',startDate:`${month}-01`,endDate:`${month}-${end}`,salesAmount:'',commissionAmount:''}],fileIds:[]};
}
export function SalesApprovalDrawer({open,onClose,month:initialMonth}:{open:boolean;onClose:()=>void;month?:string}) {
  const canSubmit=usePermission('salesApproval.submit');
  const canReadAmounts=usePermission('salesApproval.amount.field.view');
  const [status,setStatus]=useState<SalesApprovalStatus|null>(null);
  const [records,setRecords]=useState<Array<Pick<SalesApprovalDraft,'id'|'status'|'instanceCode'|'message'|'createdAt'>>>([]);
  const [month,setMonth]=useState(initialMonth??new Date().toISOString().slice(0,7));
  const [person,setPerson]=useState('');
  const [draft,setDraft]=useState<SalesApprovalDraft|null>(null);
  const [input,setInput]=useState<SalesApprovalInput>(()=>initialInput(month));
  const [preview,setPreview]=useState<SalesApprovalPreview|null>(null);
  const [loading,setLoading]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [validation,setValidation]=useState(false);
  const [dirty,setDirty]=useState(false);
  const [confirmClose,setConfirmClose]=useState(false);
  const [closeAction,setCloseAction]=useState<'close'|'choose'>('close');
  useUnsavedChangesWarning(open&&dirty);
  useEffect(()=>{
    if(!open)return;
    let active=true;setLoading(true);setError('');
    void Promise.allSettled([approvalStatus(),approvalRecords()]).then(([state,list])=>{
      if(!active)return;
      if(state.status==='fulfilled'){setStatus(state.value.data);setPerson(current=>current||state.value.data.people[0]?.userId||'');}
      else {setStatus(null);setError(getApiErrorMessage(state.reason,'无法读取飞书审批配置。'));}
      if(list.status==='fulfilled')setRecords(list.value.data);
      else setError(getApiErrorMessage(list.reason,'无法读取审批记录。'));
    }).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[open]);
  const personInfo=status?.people.find(p=>p.userId===(draft?.salespersonUserId??person));
  const editable=!!draft&&draft.status==='DRAFT'&&!preview&&canSubmit;
  const missing=!input.description.trim()||!input.paymentMethod||!input.rows.length||input.rows.some(row=>!row.platform.trim()||!row.startDate||!row.endDate||row.endDate<row.startDate||!/^\d{1,12}(\.\d{1,2})?$/.test(row.salesAmount)||!/^\d{1,12}(\.\d{1,2})?$/.test(row.commissionAmount))||!draft?.files.some(file=>file.kind==='attachment'&&input.fileIds.includes(file.id));
  function update(patch:Partial<SalesApprovalInput>){setInput(current=>({...current,...patch}));setDirty(true);setPreview(null);}
  function setRow(index:number,patch:Partial<SalesApprovalInput['rows'][number]>){update({rows:input.rows.map((row,i)=>i===index?{...row,...patch}:row)});}
  async function start(){
    setBusy(true);setError('');
    try{
      const source=(await approvalSource(person,month)).data;
      if(source.locked){setError('该月份已锁账，不能发起销售审批。');return;}
      const created=(await createSalesApproval(person,month)).data;setDraft(created);setPreview(null);setValidation(false);
      const next=initialInput(month);
      if(source.person){next.description=source.person.settlementBlock;next.rows[0]!.salesAmount=formatMoneyAmount(source.person.grossAmount).replace(/[¥,]/g,'');}
      setInput(next);setDirty(false);
    }catch(e){setError(getApiErrorMessage(e,'无法准备审批。'));}finally{setBusy(false);}
  }
  async function upload(files:File[],kind:'attachment'|'image'){
    if(!draft)return;setBusy(true);let current=draft;
    try{for(const file of files){current=(await uploadSalesApproval(current,file,kind)).data;setDraft(current);}
    }catch(e){notifyApiError(e,'文件上传失败');}finally{
      update({fileIds:[...new Set([...input.fileIds,...current.files.filter(file=>!draft.files.some(old=>old.id===file.id)).map(file=>file.id)])]});
      setBusy(false);
    }
  }
  async function review(){
    if(!draft)return;setValidation(true);if(missing)return;setBusy(true);setError('');
    try{const saved=(await saveSalesApproval(draft,input)).data;setDraft(saved);setDirty(false);const result=(await previewSalesApproval(saved.id)).data;setPreview(result);setDraft(result.draft);}catch(e){setError(getApiErrorMessage(e,'无法预览审批。'));}finally{setBusy(false);}
  }
  async function submit(){
    if(!preview)return;setBusy(true);setError('');
    try{const result=(await submitSalesApproval(preview)).data;setDraft(result);setPreview(null);setDirty(false);setRecords((await approvalRecords()).data);}catch(e){setPreview(null);setError(getApiErrorMessage(e,'未取得提交回执，请刷新审批状态后再操作。'));try{setDraft((await getSalesApproval(preview.draft.id)).data);}catch{/* Keep the existing draft and the visible uncertainty message. */}}finally{setBusy(false);}
  }
  async function selectRecord(id:string){setBusy(true);setError('');try{const result=(await getSalesApproval(id)).data;setDraft(result);setMonth(result.month);setPerson(result.salespersonUserId);setInput({...initialInput(result.month),...result.input});setPreview(null);setDirty(false);}catch(e){setError(getApiErrorMessage(e,'无法读取审批。'));}finally{setBusy(false);}}
  async function refresh(){if(!draft)return;setBusy(true);try{setDraft((await refreshSalesApproval(draft.id)).data);}catch(e){notifyApiError(e,'状态刷新失败');}finally{setBusy(false);}}
  function close(){if(busy)return;if(dirty){setCloseAction('close');setConfirmClose(true);return;}onClose();}
  function choose(){if(dirty){setCloseAction('choose');setConfirmClose(true);}else{setDraft(null);setPreview(null);}}
  const footer=draft?draft.status!=='DRAFT'?[{key:'refresh',label:'刷新审批状态',onClick:()=>void refresh(),loading:busy,loadingLabel:'正在刷新'},{key:'close',label:'关闭',onClick:close,disabled:busy}]:preview?[{key:'back',label:'返回修改',onClick:()=>setPreview(null),disabled:busy},{key:'submit',label:'确认提交飞书审批',variant:'primary' as const,onClick:()=>void submit(),loading:busy,loadingLabel:'正在提交',disabled:!canSubmit}]:[{key:'close',label:'关闭',onClick:close,disabled:busy},{key:'preview',label:'预览并提交',variant:'primary' as const,onClick:()=>void review(),loading:busy,loadingLabel:'正在准备',disabled:!canSubmit||!canReadAmounts||!status?.writesEnabled}]:[{key:'close',label:'关闭',onClick:close},{key:'start',label:'填写审批',variant:'primary' as const,onClick:()=>void start(),loading:busy,loadingLabel:'正在准备',disabled:!status?.writesEnabled||!person||!month||!canSubmit||!canReadAmounts}];
  return <><DetailDrawer open={open} onClose={close} title="商务销售审批" width="xl" footerActions={footer}>
    <div className="sales-approval-form">
      {loading?<LoadingState label="正在读取审批配置"/>:null}
      {error?<FeedbackNotice tone="error">{error}</FeedbackNotice>:null}
      {!canReadAmounts?<FeedbackNotice tone="warning">当前账号没有销售审批金额查看权限。</FeedbackNotice>:null}
      {!draft?<>
        <div className="sales-approval-form__grid"><FormField label="销售人员" required><Select ariaLabel="审批销售人员" options={status?.people.map(p=>({value:p.userId,label:p.name}))??[]} value={person} onValueChange={setPerson} disabled={loading||busy}/></FormField><FormField label="月份" required><DatePicker mode="month" ariaLabel="审批月份" value={month} onValueChange={setMonth} disabled={busy}/></FormField></div>
        {status&&!status.people.length?<ContextNote>请管理员在飞书集成中完成销售人员映射。</ContextNote>:null}
        {personInfo?<ContextNote>飞书发起人：{personInfo.applicant}</ContextNote>:null}
        {records.length?<FormField label="继续草稿或查看提交"><Select ariaLabel="已有销售审批" value="" disabled={busy||!canReadAmounts} options={records.map(r=>({value:r.id,label:`${r.createdAt.slice(0,10)} · ${statuses[r.status]??r.status}`}))} onValueChange={id=>void selectRecord(id)}/></FormField>:null}
      </>:<>
        <div className="sales-approval-form__summary"><strong>{personInfo?.name??'销售人员'} · {draft.month}</strong><StatusBadge status={tone(draft.status)} label={preview?'提交前确认':statuses[draft.status]??draft.status}/></div>
        {draft.message?<FeedbackNotice tone="warning">{draft.message}</FeedbackNotice>:null}
        {draft.instanceCode?<ContextNote>飞书审批编号：{draft.instanceCode}</ContextNote>:null}
        {preview?<ContextNote>将以 {preview.applicant}（{preview.applicantId}）发起“商务销售审批”。请核对金额和附件。</ContextNote>:personInfo?<ContextNote>飞书发起人：{personInfo.applicant}</ContextNote>:null}
        <FormField label="销售描述" required error={validation&&!input.description.trim()?'请填写销售描述':undefined}><Textarea aria-label="销售描述" value={input.description} onChange={e=>update({description:e.target.value})} disabled={!editable||busy} rows={4}/></FormField>
        <FormField label="提成支付方式" required error={validation&&!input.paymentMethod?'请选择支付方式':undefined}><Select ariaLabel="提成支付方式" options={status?.paymentOptions??[]} value={input.paymentMethod} onValueChange={value=>update({paymentMethod:value})} disabled={!editable||busy}/></FormField>
        {input.rows.map((row,index)=><section className="sales-approval-form__row" key={index} aria-label={`销售明细 ${index+1}`}>
          <div className="sales-approval-form__row-heading"><strong>销售明细 {index+1}</strong>{editable&&input.rows.length>1?<Button variant="ghost" disabled={busy} onClick={()=>update({rows:input.rows.filter((_,i)=>i!==index)})}>移除此行</Button>:null}</div>
          <div className="sales-approval-form__grid"><FormField label="平台（渠道）" required error={validation&&!row.platform.trim()?'请填写平台或渠道':undefined}><Input aria-label={`平台（渠道） ${index+1}`} value={row.platform} disabled={!editable||busy} onChange={e=>setRow(index,{platform:e.target.value})}/></FormField><FormField label="销售周期" required error={validation&&(!row.startDate||!row.endDate||row.startDate>row.endDate)?'请选择有效起止日期':undefined}><DatePicker mode="range" defaultView="exact" ariaLabel={`销售周期 ${index+1}`} value={{from:row.startDate,to:row.endDate}} onValueChange={v=>setRow(index,{startDate:v.from,endDate:v.to})} disabled={!editable||busy}/></FormField>
          <FormField label="平台销售金额" required error={validation&&!/^\d{1,12}(\.\d{1,2})?$/.test(row.salesAmount)?'请填写非负金额，最多两位小数':undefined}>{editable?<Input aria-label={`平台销售金额 ${index+1}`} inputMode="decimal" value={row.salesAmount} disabled={busy} onChange={e=>setRow(index,{salesAmount:e.target.value})}/>:<MoneyText value={row.salesAmount}/>}</FormField>
          <FormField label="平台销售提成金额" required error={validation&&!/^\d{1,12}(\.\d{1,2})?$/.test(row.commissionAmount)?'请填写非负金额，最多两位小数':undefined}>{editable?<Input aria-label={`平台销售提成金额 ${index+1}`} inputMode="decimal" value={row.commissionAmount} disabled={busy} onChange={e=>setRow(index,{commissionAmount:e.target.value})}/>:<MoneyText value={row.commissionAmount}/>}</FormField></div>
        </section>)}
        {editable?<Button variant="secondary" disabled={busy||input.rows.length>=100} onClick={()=>update({rows:[...input.rows,{...initialInput(month).rows[0]!}]})}>添加平台明细</Button>:null}
        <FormField label="销售提成明细表（含各渠道及各销售人员）" required error={validation&&!draft.files.some(f=>f.kind==='attachment'&&input.fileIds.includes(f.id))?'请添加销售提成明细附件':undefined}>{editable?<FilePicker label="添加附件" accept=".pdf,.xlsx,.xls,.docx,.png,.jpg,.jpeg" multiple disabled={busy} onFilesChange={files=>void upload(files,'attachment')} description="每个附件不超过 20 MB"/>:<span>明细附件见下方列表</span>}</FormField>
        <FormField label="图片（选填）">{editable?<FilePicker label="添加图片" accept=".png,.jpg,.jpeg" multiple disabled={busy} onFilesChange={files=>void upload(files,'image')} description="每张图片不超过 10 MB"/>:<span>图片见下方列表</span>}</FormField>
        <ul className="sales-approval-form__files">{draft.files.filter(file=>input.fileIds.includes(file.id)).map(file=><li key={file.id}><span>{file.kind==='image'?'图片':'附件'} · {file.filename}</span>{editable?<Button variant="ghost" disabled={busy} aria-label={`移除 ${file.filename}`} onClick={()=>update({fileIds:input.fileIds.filter(id=>id!==file.id)})}>移除</Button>:null}</li>)}</ul>
        {!preview?<Button variant="secondary" disabled={busy} onClick={choose}>返回选择</Button>:null}
      </>}
    </div>
  </DetailDrawer><ConfirmDialog open={confirmClose} title="关闭前确认" description="尚未预览保存的填写内容将丢失，已上传的文件会保留在草稿中。" confirmText="关闭" cancelText="继续填写" onCancel={()=>setConfirmClose(false)} onConfirm={()=>{setConfirmClose(false);setDirty(false);setDraft(null);setPreview(null);if(closeAction==='close')onClose();}}/></>;
}
