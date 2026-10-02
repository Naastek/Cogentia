import { apiGet, apiGetBlob, apiPost, apiPostBinary, apiPut } from '../client';
export interface SalesApprovalInput {
  description: string; paymentMethod: string; remarks?: string;
  rows: Array<{ platform: string; startDate: string; endDate: string; salesAmount: string; commissionAmount: string; settlement?: {personName:string; month:string; grossAmount:string; addAmount:string; deductAmount:string} }>;
  fileIds: string[];
}
export interface SalesApprovalFile { id:string; filename:string; mime:string; kind:'attachment'|'image'; size:number }
export interface SalesApprovalDraft { id:string; salespersonUserId:string; month:string; input:Partial<SalesApprovalInput>; revision:number; status:string; instanceCode:string|null; message:string|null; files:SalesApprovalFile[]; createdAt:string; updatedAt:string }
export interface SalesApprovalStatus { name:string; paymentOptions:Array<{value:string;label:string}>; people:Array<{userId:string;name:string;applicant:string;applicantId:string}>; appId:string; writesEnabled:boolean }
export interface SalesApprovalPreview { draft:SalesApprovalDraft; token:string; applicant:string; applicantId:string; paymentLabel:string }
export interface SalesApprovalConfig { enabled:boolean; approvalCode:string; revision:number; appId:string|null; writesEnabled?:boolean; bindings:Array<{user_id:string;app_id:string;feishu_user_id:string;feishu_name:string;name:string}>; users:Array<{id:string;name:string}> }
export interface SalesApprovalSource { locked:boolean; person:{name:string;grossAmount:string;commissionBase:string;settlementBlock:string;sourceFilename:string}|null }
export type SalesApprovalRecord = Pick<SalesApprovalDraft,'id'|'status'|'instanceCode'|'message'|'createdAt'|'updatedAt'|'month'|'revision'|'salespersonUserId'>;
const base='/sales-approvals';
export const approvalStatus=()=>apiGet<SalesApprovalStatus>(`${base}/status`);
export const approvalRecords=()=>apiGet<SalesApprovalRecord[]>(base);
export const approvalSource=(salespersonUserId:string,month:string)=>apiGet<SalesApprovalSource>(`${base}/source?${new URLSearchParams({salespersonUserId,month})}`);
export const createSalesApproval=(salespersonUserId:string,month:string)=>apiPost<SalesApprovalDraft>(base,{salespersonUserId,month});
export const getSalesApproval=(id:string)=>apiGet<SalesApprovalDraft>(`${base}/${encodeURIComponent(id)}`);
export const saveSalesApproval=(draft:SalesApprovalDraft,input:SalesApprovalInput)=>apiPut<SalesApprovalDraft>(`${base}/${draft.id}`,{revision:draft.revision,input});
export const uploadSalesApproval=(draft:SalesApprovalDraft,file:File,kind:'attachment'|'image')=>apiPostBinary<SalesApprovalDraft>(`${base}/${draft.id}/files?${new URLSearchParams({filename:file.name,kind,revision:String(draft.revision)})}`,file,'application/octet-stream');
export const previewSalesApproval=(id:string)=>apiPost<SalesApprovalPreview>(`${base}/${id}/preview`,{});
export const submitSalesApproval=(preview:SalesApprovalPreview)=>apiPost<SalesApprovalDraft>(`${base}/${preview.draft.id}/submit`,{revision:preview.draft.revision,token:preview.token});
export const refreshSalesApproval=(id:string)=>apiPost<SalesApprovalDraft>(`${base}/${id}/refresh`,{});
const configBase='/integration/feishu/sales-approval';
export const approvalConfig=()=>apiGet<SalesApprovalConfig>(configBase);
export const saveApprovalConfig=(config:SalesApprovalConfig)=>apiPut<SalesApprovalConfig>(configBase,{enabled:config.enabled,approvalCode:config.approvalCode,revision:config.revision});
export const bindApprovalPerson=(userId:string,feishuUserId:string,feishuName:string)=>apiPut<SalesApprovalConfig>(`${configBase}/bindings`,{userId,feishuUserId,feishuName});
export const checkApprovalConfig=()=>apiPost<{name:string;paymentOptions:Array<{value:string;label:string}>}>(`${configBase}/check`,{});

export const downloadSalesApprovalFile=(draftId:string,fileId:string)=>apiGetBlob(`${base}/${encodeURIComponent(draftId)}/files/${encodeURIComponent(fileId)}`);

export const persistSalesApprovalDraft=(draft:SalesApprovalDraft,input:SalesApprovalInput)=>apiPut<SalesApprovalDraft>(`${base}/${draft.id}/draft`,{revision:draft.revision,input});
export const archiveSalesApprovalDraft=(draft:SalesApprovalRecord)=>apiPost<{id:string}>(`${base}/${draft.id}/archive`,{revision:draft.revision});
