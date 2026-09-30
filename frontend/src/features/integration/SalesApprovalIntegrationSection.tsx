import { useEffect, useState } from 'react';
import { ActionGroup, Button, ContextNote, DataTable, ErrorState, FeedbackNotice, FormField, Input, LoadingState, Select, Switch, notification } from '@ds';
import { usePermission } from '../../lib/permission';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { approvalConfig, bindApprovalPerson, checkApprovalConfig, saveApprovalConfig, type SalesApprovalConfig } from '../../api/services/salesApproval';
import '../../business-components/sales-approval/SalesApprovalDrawer.css';
export function SalesApprovalIntegrationSection() {
  const canManage=usePermission('integration.manage');
  const canCredentials=usePermission('integration.credentials.manage');
  const [config,setConfig]=useState<SalesApprovalConfig|null>(null);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [verified,setVerified]=useState(false);
  const [person,setPerson]=useState('');
  const [feishuUserId,setFeishuUserId]=useState('');
  const [feishuName,setFeishuName]=useState('');
  const [validation,setValidation]=useState(false);
  async function load(){setLoading(true);setError('');try{setConfig((await approvalConfig()).data);}catch(e){setError(getApiErrorMessage(e,'审批配置读取失败。'));}finally{setLoading(false);}}
  useEffect(()=>{void load();},[]);
  const disabled=!canManage||!canCredentials||config?.writesEnabled===false||busy;
  async function save(){if(!config)return;setBusy(true);setError('');try{setConfig({...config,...(await saveApprovalConfig(config)).data});setVerified(false);notification.success('商务销售审批设置已保存。');}catch(e){setError(getApiErrorMessage(e,'设置保存失败。'));}finally{setBusy(false);}}
  async function check(){setBusy(true);setError('');setVerified(false);try{await checkApprovalConfig();setVerified(true);}catch(e){setError(getApiErrorMessage(e,'无法读取现有审批流程。'));}finally{setBusy(false);}}
  async function bind(){setValidation(true);if(!person||!feishuUserId.trim()||!feishuName.trim())return;setBusy(true);setError('');try{const saved=(await bindApprovalPerson(person,feishuUserId.trim(),feishuName.trim())).data;setConfig(current=>({...current,...saved}));setPerson('');setFeishuUserId('');setFeishuName('');setValidation(false);notification.success('销售人员映射已保存。');}catch(e){setError(getApiErrorMessage(e,'映射保存失败。'));}finally{setBusy(false);}}
  function selectPerson(value:string){setPerson(value);const existing=config?.bindings.find(b=>b.user_id===value&&b.app_id===config.appId);setFeishuUserId(existing?.feishu_user_id??'');setFeishuName(existing?.feishu_name??'');}
  if(loading)return <LoadingState label="正在读取销售审批设置"/>;
  if(!config)return <ErrorState title="销售审批配置不可用" description={error} onRetry={()=>void load()}/>;
  return <div className="sales-approval-form">
    <ContextNote>使用现有飞书应用提交“商务销售审批”，审批字段和节点以飞书现有流程为准。</ContextNote>
    {!config.appId?<FeedbackNotice tone="warning">请先保存飞书连接设置。</FeedbackNotice>:null}
    {error?<FeedbackNotice tone="error">{error}</FeedbackNotice>:null}
    <FormField label="商务销售审批"><Switch checked={config.enabled} disabled={disabled||!config.appId} onCheckedChange={enabled=>setConfig({...config,enabled})} aria-label="启用商务销售审批"/></FormField>
    <ActionGroup><Button onClick={()=>void save()} disabled={disabled} loading={busy} loadingLabel="正在处理">保存设置</Button><Button variant="secondary" disabled={disabled||!config.appId} onClick={()=>void check()}>核验现有流程</Button></ActionGroup>
    {verified?<ContextNote>现有审批定义已读取，字段可以适配。</ContextNote>:null}
    <DataTable rowKey="user_id" rows={config.bindings} preferenceKey="feishu.sales-approval-bindings" columns={[
      {key:'name',title:'销售人员'}, {key:'feishu_name',title:'飞书发起人'}, {key:'feishu_user_id',title:'飞书用户 ID'},
      {key:'app_id',title:'映射状态',render:row=>row.app_id===config.appId?'当前应用':'应用已变更，请重新映射'}
    ]}/>
    <div className="sales-approval-form__grid"><FormField label="销售人员" required error={validation&&!person?'请选择销售人员':undefined}><Select ariaLabel="映射销售人员" options={config.users.map(u=>({value:u.id,label:u.name}))} value={person} onValueChange={selectPerson} disabled={disabled}/></FormField><FormField label="飞书姓名" required error={validation&&!feishuName.trim()?'请填写飞书姓名':undefined}><Input aria-label="映射飞书姓名" value={feishuName} onChange={e=>setFeishuName(e.target.value)} disabled={disabled}/></FormField><FormField label="飞书用户 ID" required hint="填写该企业的 user_id。" error={validation&&!feishuUserId.trim()?'请填写飞书用户 ID':undefined}><Input aria-label="映射飞书用户 ID" value={feishuUserId} onChange={e=>setFeishuUserId(e.target.value)} disabled={disabled}/></FormField></div>
    <ActionGroup><Button onClick={()=>void bind()} disabled={disabled||!config.appId}>保存人员映射</Button></ActionGroup>
  </div>;
}
