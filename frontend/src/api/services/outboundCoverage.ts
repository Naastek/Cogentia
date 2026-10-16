import { apiGet, apiPost, apiPut } from '../client';
import type { ApiResponse } from '../types';

export interface OutboundCoverageDay {
  businessDate: string;
  version: number;
  plan: { warehouseIds: string[]; timeZone: string; cutoffLocal: string; cutoffAt: string } | null;
  warehouses: Array<{id:string;name:string}>;
  expected: Array<{warehouseId:string;warehouseName:string;lineCount:number;sourceToken:string;state:string;outcome:'complete'|'zero'|null;confirmedAt:string|null}>;
  unexpectedWarehouseIds:string[];
  sourcePending:boolean;
  deadlinePassed:boolean;
  verified:boolean;
}
export interface OutboundAmountIssue extends Record<string,unknown> {
  id:string;outboundDate:string;quantity:number;amountStatus:string;packageId:string|null;
  warehouse:{id:string;name:string};goods:{id:string;code:string|null;name:string}|null;
  importedAmountCents:number|null;amountIssueType:string|null;amountIssueMessage:string|null;
  packagePeerCount:number;packagePeersTruncated:boolean;
  packagePeers:Array<{id:string;outboundDate:string;warehouse:{id:string;name:string};goods:{id:string;code:string;name:string}|null;quantity:number;selected:boolean}>;
}
export interface OutboundAmountIssueResult {
  data:{rows:OutboundAmountIssue[];pagination:{total:number;page:number;hasMore:boolean}};
  dataRevision:string;
}
export function getOutboundCoverageDay(date:string):Promise<ApiResponse<OutboundCoverageDay>> {
  return apiGet(`/outbound-coverage/${encodeURIComponent(date)}`);
}
export function saveOutboundCoverageDay(date:string,input:{expectedVersion:number;warehouseIds:string[];timeZone:string;cutoffLocal:string;scopeConfirmed:true}):Promise<ApiResponse<OutboundCoverageDay>> {
  return apiPut(`/outbound-coverage/${encodeURIComponent(date)}`,input);
}
export function confirmOutboundCoverageDay(date:string,input:{expectedVersion:number;warehouseId:string;sourceToken:string;outcome:'complete'|'zero';confirmed:true}):Promise<ApiResponse<OutboundCoverageDay>> {
  return apiPost(`/outbound-coverage/${encodeURIComponent(date)}/confirmations`,input);
}
export function getOutboundAmountIssues(query:URLSearchParams):Promise<ApiResponse<OutboundAmountIssueResult>> {
  return apiGet(`/outbound-dashboard/amount-issues?${query}`);
}
