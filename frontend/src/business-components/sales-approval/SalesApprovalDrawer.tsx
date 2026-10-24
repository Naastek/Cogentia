import { useEffect, useState } from 'react';
import { Button, Checkbox, ConfirmDialog, ContextNote, DatePicker, DetailDrawer, FeedbackNotice, FilePicker, FormField, Input, LoadingState, MoneyText, notification, Select, StatusBadge, Textarea } from '@ds';
import { ApiError } from '../../api/client';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { notifyApiError } from '../../app/feedbackAdapter';
import { getRuntimeUser, usePermission } from '../../lib/permission';
import { useUnsavedChangesWarning } from '../../lib/navigation/useUnsavedChangesWarning';
import { archiveSalesApprovalDraft, persistSalesApprovalDraft, type SalesApprovalRecord, approvalRecords, approvalStatus, createSalesApproval, downloadSalesApprovalFile, getSalesApproval, previewSalesApproval, refreshSalesApproval, saveSalesApproval, submitSalesApproval, uploadSalesApproval, type SalesApprovalDraft, type SalesApprovalInput, type SalesApprovalPreview, type SalesApprovalStatus } from '../../api/services/salesApproval';
import './SalesApprovalDrawer.css';
import { SettlementRows } from './SettlementRows';
import { emptySettlementRow, settlementSummary, type ApprovalRow } from './settlement';
import { fetchSalesMonthlyStatsPersonSourceFile } from '../../api/services/salesMonthlyStats';

const statuses:Record<string,string>={DRAFT:'草稿',ARCHIVED:'已删除草稿',UPLOADING:'正在上传',SUBMITTING:'正在提交',UNKNOWN:'提交结果待确认',PENDING:'审批中',APPROVED:'已通过',REJECTED:'已拒绝',CANCELED:'已撤销',DELETED:'飞书已删除'};
const tone=(status:string)=>status==='APPROVED'?'success':['REJECTED','UNKNOWN'].includes(status)?'warning':'disabled';
function initialInput(month:string):SalesApprovalInput {
  const [year,number]=month.split('-').map(Number);
  const end=new Date(year!,number!,0).getDate();
  return {description:'',paymentMethod:'',rows:[{platform:'',startDate:`${month}-01`,endDate:`${month}-${end}`,salesAmount:'',commissionAmount:''}],fileIds:[]};
}
export function SalesApprovalDrawer({open,onClose,month:initialMonth,initialRows,referenceBases=[],sourceFiles=[]}:{open:boolean;onClose:()=>void;month?:string;initialRows?:ApprovalRow[];referenceBases?:Array<{name:string;month:string;amount:string}>;sourceFiles?:Array<{personId:string;filename:string}>}) {
  const currentUser=getRuntimeUser();
  const [checked,setChecked]=useState(false);
  const [attachmentOwner,setAttachmentOwner]=useState('');
  const canSubmit=usePermission('salesApproval.submit');
  const canReadAmounts=usePermission('salesApproval.amount.field.view');
  const [status,setStatus]=useState<SalesApprovalStatus|null>(null);
  const [records,setRecords]=useState<SalesApprovalRecord[]>([]);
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
  const [deleteTarget,setDeleteTarget]=useState<SalesApprovalRecord|null>(null);
  const [conflictDraft,setConflictDraft]=useState<SalesApprovalDraft|null>(null);
  const [confirmOverwrite,setConfirmOverwrite]=useState(false);
  const [deleteError,setDeleteError]=useState('');
  const [closeAction,setCloseAction]=useState<'close'|'choose'>('close');
  useUnsavedChangesWarning(open&&dirty);
  useEffect(()=>{
    if(!open)return;
    let active=true;setLoading(true);setError('');
    void Promise.allSettled([approvalStatus(),approvalRecords()]).then(([state,list])=>{
      if(!active)return;
      if(state.status==='fulfilled'){setStatus(state.value.data);setPerson(state.value.data.people.find(p=>p.userId===currentUser?.id)?.userId??'');}
      else {setStatus(null);setError(getApiErrorMessage(state.reason,'无法读取飞书审批配置。'));}
      if(list.status==='fulfilled')setRecords(list.value.data);
      else setError(getApiErrorMessage(list.reason,'无法读取审批记录。'));
    }).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[open,currentUser?.id]);
  const personInfo=status?.people.find(p=>p.userId===(draft?.salespersonUserId??person));
  const legacyApplicant=!!draft&&draft.salespersonUserId!==currentUser?.id;
  const editable=!!draft&&draft.status==='DRAFT'&&!preview&&canSubmit&&canReadAmounts&&!!status?.writesEnabled&&!legacyApplicant;
  const batchMode=input.rows.every(row=>!!row.settlement);
  const missing=(!batchMode&&!input.description.trim())||!input.paymentMethod||!input.rows.length||input.rows.some(row=>!row.platform.trim()||(row.settlement&&!row.settlement.personName.trim())||!row.startDate||!row.endDate||row.endDate<row.startDate||!/^\d{1,12}(\.\d{1,2})?$/.test(row.salesAmount)||!/^\d{1,12}(\.\d{1,2})?$/.test(row.commissionAmount))||!draft?.files.some(file=>file.kind==='attachment'&&input.fileIds.includes(file.id));
  function update(patch:Partial<SalesApprovalInput>){setInput(current=>{const next={...current,...patch};if(next.rows.every(row=>row.settlement))next.description=settlementSummary(next.rows,next.remarks);return next;});setChecked(false);setDirty(true);setPreview(null);}
  function setRow(index:number,patch:Partial<SalesApprovalInput['rows'][number]>){update({rows:input.rows.map((row,i)=>i===index?{...row,...patch}:row)});}
  async function start(){
    setBusy(true);setError('');
    try{
      const created=(await createSalesApproval(person,month)).data;setDraft(created);setPreview(null);setValidation(false);
      const rows=month===initialMonth&&initialRows?.length?structuredClone(initialRows):[emptySettlementRow(month,currentUser?.name??'')];
      const next={...initialInput(month),rows,description:settlementSummary(rows)};
      setInput(next);setChecked(false);setDirty(true);setRecords(current=>[created,...current]);
    }catch(e){setError(getApiErrorMessage(e,'无法准备审批。'));}finally{setBusy(false);}
  }
  async function upload(files:File[],kind:'attachment'|'image'){
    if(!draft)return;setBusy(true);let current=draft;
    try{for(const file of files){const named=attachmentOwner?new File([file],`${attachmentOwner}_${file.name}`,{type:file.type}):file;current=(await uploadSalesApproval(current,named,kind)).data;setDraft(current);}
    }catch(e){notifyApiError(e,'文件上传失败');}finally{
      update({fileIds:[...new Set([...input.fileIds,...current.files.filter(file=>!draft.files.some(old=>old.id===file.id)).map(file=>file.id)])]});
      setBusy(false);
    }
  }
  async function saveDraft(target=draft){
    if(!target)return;setBusy(true);setError('');
    try{const saved=(await persistSalesApprovalDraft(target,input)).data;setDraft(saved);setInput({...initialInput(saved.month),...saved.input});setDirty(false);setConflictDraft(null);setConfirmOverwrite(false);setRecords(current=>current.map(record=>record.id===saved.id?saved:record));notification.success('草稿已保存。');}
    catch(e){setConfirmOverwrite(false);setError(getApiErrorMessage(e,'草稿保存失败，填写内容已保留。'));
      if(e instanceof ApiError&&e.code==='APPROVAL_DRAFT_CHANGED'){
        try{const latest=(await getSalesApproval(target.id)).data;setConflictDraft(latest.status==='DRAFT'?latest:null);setError(latest.status==='DRAFT'?'其他窗口已更新草稿，当前填写内容仍保留。':'这条草稿已进入其他状态，当前填写内容仍保留，请返回查看记录。');}catch{setError('无法读取最新草稿，当前填写内容仍保留，请重试保存。');}
      }
    }finally{setBusy(false);}
  }
  async function deleteDraft(){
    if(!deleteTarget)return;setBusy(true);setDeleteError('');
    try{await archiveSalesApprovalDraft(deleteTarget);setRecords(current=>current.filter(record=>record.id!==deleteTarget.id));if(draft?.id===deleteTarget.id){setDraft(null);setPreview(null);setDirty(false);}setDeleteTarget(null);notification.success('草稿已删除。');}
    catch(e){setDeleteError(getApiErrorMessage(e,'草稿删除失败，请重试。'));
      if(e instanceof ApiError&&['APPROVAL_DRAFT_CHANGED','APPROVAL_ALREADY_SUBMITTED'].includes(e.code)){
        try{setRecords((await approvalRecords()).data);setDeleteTarget(null);setError('草稿已变化，列表已刷新，请核对后重新操作。');}catch{setDeleteError('无法刷新草稿列表，请关闭后重新打开审批。');}
      }
    }finally{setBusy(false);}
  }
  async function review(){
    if(!draft)return;setValidation(true);if(missing)return;if(batchMode&&!checked){setError('请先核对全部人员金额和附件。');return;}setBusy(true);setError('');
    try{const saved=(await saveSalesApproval(draft,input)).data;setDraft(saved);setInput({...initialInput(saved.month),...saved.input});setDirty(false);setRecords(current=>current.map(record=>record.id===saved.id?saved:record));const result=(await previewSalesApproval(saved.id)).data;setPreview(result);setDraft(result.draft);}catch(e){setError(getApiErrorMessage(e,'无法预览审批。'));}finally{setBusy(false);}
  }
  async function download(fileId:string,filename:string){
    if(!draft)return;
    try{const blob=await downloadSalesApprovalFile(draft.id,fileId);const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){notifyApiError(e,'附件下载失败');}
  }
  async function importTables(){
    if(!draft)return;setBusy(true);let current=draft;const included=[...input.fileIds];
    try{for(const file of sourceFiles){const existing=current.files.find(f=>f.filename===file.filename);if(existing){included.push(existing.id);continue;}const blob=await fetchSalesMonthlyStatsPersonSourceFile(file.personId);const previousIds=new Set(current.files.map(f=>f.id));current=(await uploadSalesApproval(current,new File([blob],file.filename,{type:blob.type}),'attachment')).data;included.push(...current.files.filter(f=>!previousIds.has(f.id)).map(f=>f.id));setDraft(current);}}
    catch(e){notifyApiError(e,'部分表格未带入，请重试或手动上传');}
    finally{update({fileIds:[...new Set(included)]});setBusy(false);}
  }
  async function submit(){
    if(!preview)return;setBusy(true);setError('');
    try{const result=(await submitSalesApproval(preview)).data;setDraft(result);setPreview(null);setDirty(false);setRecords((await approvalRecords()).data);}catch(e){setPreview(null);setError(getApiErrorMessage(e,'未取得提交回执，请刷新审批状态后再操作。'));try{setDraft((await getSalesApproval(preview.draft.id)).data);}catch{/* Keep the existing draft and the visible uncertainty message. */}}finally{setBusy(false);}
  }
  async function selectRecord(id:string){setBusy(true);setError('');try{const result=(await getSalesApproval(id)).data;setDraft(result);setConflictDraft(null);setMonth(result.month);setInput({...initialInput(result.month),...result.input});setPreview(null);setChecked(false);setDirty(false);}catch(e){setError(getApiErrorMessage(e,'无法读取审批。'));}finally{setBusy(false);}}
  async function refresh(){if(!draft)return;setBusy(true);try{setDraft((await refreshSalesApproval(draft.id)).data);}catch(e){notifyApiError(e,'状态刷新失败');}finally{setBusy(false);}}
  function close(){if(busy)return;if(dirty){setCloseAction('close');setConfirmClose(true);return;}onClose();}
  function choose(){if(draft)setRecords(current=>current.map(record=>record.id===draft.id?draft:record));if(dirty){setCloseAction('choose');setConfirmClose(true);}else{setDraft(null);setPreview(null);}}
  const footer=draft?draft.status!=='DRAFT'?[{key:'refresh',label:'刷新审批状态',onClick:()=>void refresh(),loading:busy,loadingLabel:'正在刷新'},{key:'close',label:'关闭',onClick:close,disabled:busy}]:preview?[{key:'back',label:'返回修改',onClick:()=>setPreview(null),disabled:busy},{key:'submit',label:'确认提交飞书审批',variant:'primary' as const,onClick:()=>void submit(),loading:busy,loadingLabel:'正在提交',disabled:!canSubmit}]:[{key:'close',label:'关闭',onClick:close,disabled:busy},{key:'save-draft',label:'保存草稿',onClick:()=>void saveDraft(),disabled:busy||!editable},{key:'preview',label:'预览并提交',variant:'primary' as const,onClick:()=>void review(),loading:busy,loadingLabel:'正在准备',disabled:!canSubmit||!canReadAmounts||!status?.writesEnabled||legacyApplicant}]:[{key:'close',label:'关闭',onClick:close},{key:'start',label:'填写审批',variant:'primary' as const,onClick:()=>void start(),loading:busy,loadingLabel:'正在准备',disabled:!status?.writesEnabled||!person||!month||!canSubmit||!canReadAmounts}];
  return <><DetailDrawer open={open} onClose={close} title="商务销售审批" width="xl" footerActions={footer}>
    <div className="sales-approval-form">
      {loading?<LoadingState label="正在读取审批配置"/>:null}
      {error?<FeedbackNotice tone="error">{error}</FeedbackNotice>:null}
      {conflictDraft&&draft?.id===conflictDraft.id?<Button disabled={busy} onClick={()=>setConfirmOverwrite(true)}>使用当前填写覆盖最新草稿</Button>:null}
      {!canReadAmounts?<FeedbackNotice tone="warning">当前账号没有销售审批金额查看权限。</FeedbackNotice>:null}
      {!draft?<>
        <div className="sales-approval-form__grid"><FormField label="流程发起人"><span>{currentUser?.name??'当前登录用户'}</span></FormField><FormField label="月份" required><DatePicker mode="month" ariaLabel="审批月份" value={month} onValueChange={setMonth} disabled={busy}/></FormField></div>
        {status&&!person?<FeedbackNotice tone="warning">请先在飞书集成中绑定当前账号的飞书身份。</FeedbackNotice>:null}
        <ContextNote>所有人员的数据和附件汇总为一张审批单。</ContextNote>
        {records.length?<section aria-label="审批记录"><ul className="sales-approval-form__records">{records.map(record=><li key={record.id}>
          <div><strong>{record.month}</strong><StatusBadge status={tone(record.status)} label={statuses[record.status]??record.status}/><span>创建于 {record.createdAt.slice(0,10)}</span></div>
          <div><Button variant="secondary" disabled={busy||!canReadAmounts} onClick={()=>void selectRecord(record.id)}>{record.status==='DRAFT'&&record.salespersonUserId===currentUser?.id&&canSubmit?'继续编辑':'查看记录'}</Button>
          {record.status==='DRAFT'&&record.salespersonUserId===currentUser?.id&&canSubmit&&canReadAmounts&&status?.writesEnabled?<Button variant="ghost" disabled={busy} onClick={()=>{setDeleteError('');setDeleteTarget(record);}}>删除草稿</Button>:null}</div>
        </li>)}</ul></section>:null}
      </>:<>
        <div className="sales-approval-form__summary"><strong>{draft.month}，{batchMode?`${input.rows.length} 条人员明细`:personInfo?.name??'销售明细'}</strong><StatusBadge status={tone(draft.status)} label={preview?'提交前确认':statuses[draft.status]??draft.status}/></div>
        {legacyApplicant&&draft.status==='DRAFT'?<FeedbackNotice tone="warning">旧草稿的发起人不是当前账号，请返回选择并新建本人发起的审批。历史记录保留。</FeedbackNotice>:null}
        {draft.message?<FeedbackNotice tone="warning">{draft.message}</FeedbackNotice>:null}
        {draft.instanceCode?<ContextNote>飞书审批编号：{draft.instanceCode}</ContextNote>:null}
        {preview?<ContextNote>将以 {preview.applicant}（{preview.applicantId}）发起“商务销售审批”。请核对金额和附件。</ContextNote>:personInfo?<ContextNote>飞书发起人：{personInfo.applicant}</ContextNote>:null}
        {editable?<FormField label="附件归属"><Select ariaLabel="附件归属" value={attachmentOwner} onValueChange={setAttachmentOwner} disabled={busy} options={[{value:'',label:'全员汇总'},...Array.from(new Set(input.rows.flatMap(row=>row.settlement?.personName?[`${row.settlement.personName}_${row.settlement.month}`]:[]))).map(name=>({value:name,label:name.replace(/_(\d{4}-\d{2})$/, '（$1）')}))]}/></FormField>:null}
        {editable&&month===initialMonth&&sourceFiles.length?<Button disabled={busy} onClick={()=>void importTables()}>带入本月已导入表格</Button>:null}
        <FormField label="全部人员销售表格" required error={validation&&!draft.files.some(f=>f.kind==='attachment'&&input.fileIds.includes(f.id))?'请添加销售提成明细附件':undefined}>{editable?<FilePicker label="上传表格附件" accept=".pdf,.xlsx,.xls,.docx,.png,.jpg,.jpeg" multiple disabled={busy} onFilesChange={files=>void upload(files,'attachment')} description="每个附件不超过 20 MB"/>:<span>明细附件见下方列表</span>}</FormField>
        <FormField label="对应投流截图">{editable?<FilePicker label="上传投流截图" accept=".png,.jpg,.jpeg" multiple disabled={busy} onFilesChange={files=>void upload(files,'image')} description="每张图片不超过 10 MB"/>:<span>图片见下方列表</span>}</FormField>
        <ul className="sales-approval-form__files">{draft.files.filter(file=>input.fileIds.includes(file.id)).map(file=><li key={file.id}><span>{file.kind==='image'?'图片':'表格'}：{file.filename}</span><Button variant="ghost" disabled={busy} onClick={()=>void download(file.id,file.filename)}>下载核对</Button>{editable?<Button variant="ghost" disabled={busy} aria-label={`移除 ${file.filename}`} onClick={()=>update({fileIds:input.fileIds.filter(id=>id!==file.id)})}>移除</Button>:null}</li>)}</ul>
        {!batchMode?<FormField label="销售描述" required error={validation&&!input.description.trim()?'请填写销售描述':undefined}><Textarea aria-label="销售描述" value={input.description} onChange={e=>update({description:e.target.value})} disabled={!editable||busy} rows={4}/></FormField>:null}
        <FormField label="提成支付方式" required error={validation&&!input.paymentMethod?'请选择支付方式':undefined}><Select ariaLabel="提成支付方式" options={status?.paymentOptions??[]} value={input.paymentMethod} onValueChange={value=>update({paymentMethod:value})} disabled={!editable||busy}/></FormField>
        {batchMode?<SettlementRows referenceBases={referenceBases} rows={input.rows} editable={editable&&!busy} validation={validation} onChange={rows=>update({rows})}/>:input.rows.map((row,index)=><section className="sales-approval-form__row" key={index} aria-label={`销售明细 ${index+1}`}>
          <div className="sales-approval-form__row-heading"><strong>销售明细 {index+1}</strong>{editable&&input.rows.length>1?<Button variant="ghost" disabled={busy} onClick={()=>update({rows:input.rows.filter((_,i)=>i!==index)})}>移除此行</Button>:null}</div>
          <div className="sales-approval-form__grid"><FormField label="平台（渠道）" required error={validation&&!row.platform.trim()?'请填写平台或渠道':undefined}><Input aria-label={`平台（渠道） ${index+1}`} value={row.platform} disabled={!editable||busy} onChange={e=>setRow(index,{platform:e.target.value})}/></FormField><FormField label="销售周期" required error={validation&&(!row.startDate||!row.endDate||row.startDate>row.endDate)?'请选择有效起止日期':undefined}><DatePicker mode="range" defaultView="exact" ariaLabel={`销售周期 ${index+1}`} value={{from:row.startDate,to:row.endDate}} onValueChange={v=>setRow(index,{startDate:v.from,endDate:v.to})} disabled={!editable||busy}/></FormField>
          <FormField label="平台销售金额" required error={validation&&!/^\d{1,12}(\.\d{1,2})?$/.test(row.salesAmount)?'请填写非负金额，最多两位小数':undefined}>{editable?<Input aria-label={`平台销售金额 ${index+1}`} inputMode="decimal" value={row.salesAmount} disabled={busy} onChange={e=>setRow(index,{salesAmount:e.target.value})}/>:<MoneyText value={row.salesAmount}/>}</FormField>
          <FormField label="平台销售提成金额" required error={validation&&!/^\d{1,12}(\.\d{1,2})?$/.test(row.commissionAmount)?'请填写非负金额，最多两位小数':undefined}>{editable?<Input aria-label={`平台销售提成金额 ${index+1}`} inputMode="decimal" value={row.commissionAmount} disabled={busy} onChange={e=>setRow(index,{commissionAmount:e.target.value})}/>:<MoneyText value={row.commissionAmount}/>}</FormField></div>
        </section>)}
        {!batchMode&&editable?<Button variant="secondary" disabled={busy||input.rows.length>=100} onClick={()=>update({rows:[...input.rows,{...initialInput(month).rows[0]!}]})}>添加平台明细</Button>:null}
        {batchMode?<>
          <FormField label="备注"><Textarea aria-label="审批备注" value={input.remarks??''} disabled={!editable||busy} onChange={e=>update({remarks:e.target.value})} rows={2}/></FormField>
          <FormField label="人员及月度信息汇总"><Textarea aria-label="人员及月度信息汇总" value={input.description} readOnly rows={12}/></FormField>
          {editable?<label className="sales-approval-form__confirm"><Checkbox aria-label="已核对全部人员金额和附件" checked={checked} onChange={e=>setChecked(e.target.checked)} disabled={busy}/>已核对全部人员金额和附件</label>:null}
        </>:null}
        {!preview?<Button variant="secondary" disabled={busy} onClick={choose}>返回选择</Button>:null}
      </>}
    </div>
  </DetailDrawer><ConfirmDialog loading={busy} risk="danger" open={confirmOverwrite} title="覆盖最新草稿？" description="其他窗口已保存新的内容。确认后，将用当前页面的填写内容替换该版本；已上传的附件仍保留。" confirmText="确认覆盖并保存" onCancel={()=>{if(!busy)setConfirmOverwrite(false);}} onConfirm={()=>{if(!busy&&conflictDraft)void saveDraft(conflictDraft);}}/><ConfirmDialog loading={busy} risk="danger" open={!!deleteTarget} title="删除草稿？" description={`${deleteTarget?.month??''} 的草稿将从列表移除，记录和附件保留供追溯。${deleteError?` ${deleteError}`:''}`} confirmText="删除草稿" cancelText="取消" onCancel={()=>{if(!busy)setDeleteTarget(null);}} onConfirm={()=>{if(!busy)void deleteDraft();}}/><ConfirmDialog open={confirmClose} title="关闭前确认" description="尚未保存的填写内容将丢失，已上传的文件会保留在草稿中。" confirmText="关闭" cancelText="继续填写" onCancel={()=>setConfirmClose(false)} onConfirm={()=>{setConfirmClose(false);setDirty(false);setDraft(null);setPreview(null);if(closeAction==='close')onClose();}}/></>;
}
