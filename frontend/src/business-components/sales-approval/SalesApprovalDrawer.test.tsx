import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { setRuntimeUser } from '../../lib/permission';
import * as stats from '../../api/services/salesMonthlyStats';
import * as api from '../../api/services/salesApproval';
import { SalesApprovalDrawer } from './SalesApprovalDrawer';
import { emptySettlementRow, netAmount, sumSourceAmounts } from './settlement';
vi.mock('../../api/services/salesApproval',()=>({approvalStatus:vi.fn(),approvalRecords:vi.fn(),createSalesApproval:vi.fn(),getSalesApproval:vi.fn(),saveSalesApproval:vi.fn(),uploadSalesApproval:vi.fn(),previewSalesApproval:vi.fn(),submitSalesApproval:vi.fn(),refreshSalesApproval:vi.fn(),downloadSalesApprovalFile:vi.fn()}));
const envelope=<T,>(data:T)=>({data});
const people=[{userId:'other',name:'其他人',applicant:'其他人',applicantId:'other_feishu'},{userId:'me',name:'本人',applicant:'本人',applicantId:'my_feishu'}];
function row(name:string,gross:string,deduct:string){const value=emptySettlementRow('2026-08',name);value.settlement={...value.settlement!,grossAmount:gross,deductAmount:deduct};value.salesAmount=netAmount(value);value.commissionAmount='20.00';return value;}
let draft:api.SalesApprovalDraft;
beforeEach(()=>{
 vi.resetAllMocks();
 vi.spyOn(stats,'fetchSalesMonthlyStatsPersonSourceFile').mockResolvedValue(new Blob(['table']));
 setRuntimeUser({id:'me',name:'本人',label:'本人',roleId:'system_admin',source:'real',permissions:['salesApproval.view','salesApproval.submit','salesApproval.amount.field.view']});
 draft={id:'draft',salespersonUserId:'me',month:'2026-08',input:{},revision:1,status:'DRAFT',instanceCode:null,message:null,files:[],createdAt:'2026-08-01',updatedAt:'2026-08-01'};
 vi.mocked(api.approvalStatus).mockResolvedValue(envelope({name:'商务销售审批',people,paymentOptions:[{value:'salary',label:'工资发放'}],appId:'app',writesEnabled:true}));
 vi.mocked(api.approvalRecords).mockResolvedValue(envelope([]));
 vi.mocked(api.createSalesApproval).mockImplementation(async()=>envelope(draft));
 vi.mocked(api.uploadSalesApproval).mockImplementation(async(_draft,file,kind)=>{draft={...draft,revision:draft.revision+1,files:[...draft.files,{id:`file-${draft.files.length}`,filename:file.name,mime:file.type,kind,size:file.size}]};return envelope(draft);});
 vi.mocked(api.saveSalesApproval).mockImplementation(async(_draft,input)=>{draft={...draft,revision:draft.revision+1,input};return envelope(draft);});
 vi.mocked(api.previewSalesApproval).mockImplementation(async()=>envelope({draft,token:'preview',applicant:'本人',applicantId:'my_feishu',paymentLabel:'工资发放'}));
 vi.mocked(api.submitSalesApproval).mockImplementation(async()=>envelope({...draft,status:'PENDING',instanceCode:'one-instance'}));
});
afterEach(()=>setRuntimeUser(undefined));
describe('combined sales approval',()=>{
 it('aggregates original fee precision before rounding to cents',()=>{
  expect(sumSourceAmounts(['0.005','0.005'])).toBe('0.01');
  expect(sumSourceAmounts(['100.004','0.001'])).toBe('100.01');
 });
 it('keeps two source workbooks and reselects a removed attachment without uploading it again',async()=>{
  const sourceFiles=[{personId:'A',filename:'2026-08_甲_A_销售.xlsx'},{personId:'B',filename:'2026-08_乙_B_销售.xlsx'}];
  render(<SalesApprovalDrawer open onClose={()=>{}} month="2026-08" initialRows={[row('甲','100','10'),row('乙','200','20')]} sourceFiles={sourceFiles}/>);
  await waitFor(()=>expect(screen.getByRole('button',{name:'填写审批'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'填写审批'}));
  fireEvent.click(await screen.findByRole('button',{name:'带入本月已导入表格'}));
  await screen.findByText('表格 · 2026-08_乙_B_销售.xlsx');
  expect(api.uploadSalesApproval).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button',{name:'移除 2026-08_甲_A_销售.xlsx'}));
  expect(screen.queryByText('表格 · 2026-08_甲_A_销售.xlsx')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'带入本月已导入表格'}));
  await screen.findByText('表格 · 2026-08_甲_A_销售.xlsx');
  expect(api.uploadSalesApproval).toHaveBeenCalledTimes(2);
 });

 it('uses the signed-in applicant, collects multiple people and files, and submits one verified form',async()=>{
  const {container}=render(<SalesApprovalDrawer open onClose={()=>{}} month="2026-08" initialRows={[row('人员甲','1000.15','100.10'),row('人员乙','2000.00','200.00')]}/>);
  await waitFor(()=>expect(screen.getByRole('button',{name:'填写审批'})).toBeEnabled());
  expect(screen.queryByRole('combobox',{name:'销售人员'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'填写审批'}));
  await screen.findByLabelText('销售人员 1');
  expect(api.createSalesApproval).toHaveBeenCalledWith('me','2026-08');
  const inputs=container.ownerDocument.querySelectorAll('input[type=file]');
  fireEvent.change(inputs[0]!,{target:{files:[new File(['table'],'甲.xlsx'),new File(['table'],'乙.xlsx')]}});
  await screen.findByText('表格 · 乙.xlsx');
  fireEvent.change(inputs[1]!,{target:{files:[new File(['image'],'投流.png',{type:'image/png'})]}});
  await screen.findByText('图片 · 投流.png');
  fireEvent.click(screen.getByRole('combobox',{name:'提成支付方式'}));
  fireEvent.click(screen.getByRole('option',{name:'工资发放'}));
  expect((screen.getByLabelText('人员及月度信息汇总') as HTMLTextAreaElement).value).toContain('计提成销售额合计：2700.05');
  fireEvent.click(screen.getByRole('button',{name:'预览并提交'}));
  expect(api.previewSalesApproval).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox',{name:'已核对全部人员金额和附件'}));
  fireEvent.click(screen.getByRole('button',{name:'预览并提交'}));
  await screen.findByRole('button',{name:'确认提交飞书审批'});
  expect(draft.input.rows).toHaveLength(2);expect(draft.input.fileIds).toHaveLength(3);
  fireEvent.click(screen.getByRole('button',{name:'确认提交飞书审批'}));
  await screen.findByText('飞书审批编号：one-instance');
  expect(api.submitSalesApproval).toHaveBeenCalledTimes(1);
 });
 it('returns from a legacy delegated draft and creates the next draft as the signed-in user',async()=>{
  vi.mocked(api.approvalRecords).mockResolvedValue(envelope([{id:'legacy',status:'DRAFT',instanceCode:null,message:null,createdAt:'2026-08-01'}]));
  vi.mocked(api.getSalesApproval).mockResolvedValue(envelope({...draft,id:'legacy',salespersonUserId:'other'}));
  render(<SalesApprovalDrawer open onClose={()=>{}} month="2026-08"/>);
  fireEvent.click(await screen.findByRole('combobox',{name:'已有销售审批'}));
  fireEvent.click(screen.getByRole('option',{name:'2026-08-01 · 草稿'}));
  await screen.findByText('旧草稿的发起人不是当前账号，请返回选择并新建本人发起的审批。历史记录保留。');
  expect(screen.getByRole('button',{name:'预览并提交'})).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'返回选择'}));
  fireEvent.click(screen.getByRole('button',{name:'填写审批'}));
  await waitFor(()=>expect(api.createSalesApproval).toHaveBeenCalledWith('me','2026-08'));
 });
 it('does not substitute another mapped person when the signed-in account is unbound',async()=>{
  vi.mocked(api.approvalStatus).mockResolvedValue(envelope({name:'商务销售审批',people:people.slice(0,1),paymentOptions:[],appId:'app',writesEnabled:true}));
  render(<SalesApprovalDrawer open onClose={()=>{}} month="2026-08"/>);
  await screen.findByText('请先在飞书集成中绑定当前账号的飞书身份。');
  expect(screen.getByRole('button',{name:'填写审批'})).toBeDisabled();
  expect(api.createSalesApproval).not.toHaveBeenCalled();
 });
});
