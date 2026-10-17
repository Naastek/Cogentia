import { apiGet, apiPost, apiPut } from '../client';
import type { ApiResponse } from '../types';

export interface CoverageWarehouse {id:string;name:string;status:string}
export interface CoveragePlan {
  warehouseIds:string[];timeZone:string;cutoffLocal:string;cutoffAt:string;
  schemaVersion?:2;warehouseSnapshots?:Array<CoverageWarehouse & {snapshotAt:string}>;
  configurationBatchId?:string;effectiveRange?:{from:string;to:string};catalogToken?:string;
}
export interface OutboundCoverageDay {
  businessDate:string;version:number;plan:CoveragePlan|null;
  warehouses:CoverageWarehouse[];catalogToken:string;defaultWarehouseIds:string[];
  snapshotAvailability:'not_configured'|'available'|'legacy_missing';catalogChanged:boolean|null;reasonCodes:string[];
  expected:Array<{warehouseId:string;warehouseName:string;warehouseNameSource:string;warehouseStatus:string|null;
    lineCount:number;sourceToken:string;state:string;observedState:string;zeroActivityConfirmed:boolean;
    outcome:'complete'|'zero'|null;confirmedAt:string|null}>;
  unexpectedWarehouseIds:string[];sourcePending:boolean;deadlinePassed:boolean;verified:boolean;
}
export interface OutboundCoverageRange {
  from:string;to:string;warehouses:CoverageWarehouse[];catalogToken:string;defaultWarehouseIds:string[];verified:boolean;
  days:Array<Omit<OutboundCoverageDay,'warehouses'|'catalogToken'|'defaultWarehouseIds'>>;
}
export interface CoverageBatchInput {from:string;to:string;warehouseIds:string[];timeZone:string;cutoffTime:string}
export interface CoveragePreview extends CoverageBatchInput {
  catalogToken:string;warehouses:CoverageWarehouse[];expectedVersions:Record<string,number>;
  days:Array<{businessDate:string;cutoffLocal:string;cutoffAt:string}>;
}
export interface CoverageHistory {
  businessDate:string;versions:Array<{version:number;plan:CoveragePlan;createdAt:string;snapshotAvailability:string;
    confirmations:Array<{warehouseId:string;outcome:'complete'|'zero';confirmedAt:string}>}>;nextBeforeVersion:number|null;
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
export function saveOutboundCoverageDay(date:string,input:{expectedVersion:number;warehouseIds:string[];timeZone:string;cutoffLocal:string;scopeConfirmed:true;catalogToken?:string}):Promise<ApiResponse<OutboundCoverageDay>> {
  return apiPut(`/outbound-coverage/${encodeURIComponent(date)}`,input);
}
export function confirmOutboundCoverageDay(date:string,input:{expectedVersion:number;warehouseId:string;sourceToken:string;outcome:'complete'|'zero';confirmed:true}):Promise<ApiResponse<OutboundCoverageDay>> {
  return apiPost(`/outbound-coverage/${encodeURIComponent(date)}/confirmations`,input);
}
export function getOutboundAmountIssues(query:URLSearchParams):Promise<ApiResponse<OutboundAmountIssueResult>> {
  return apiGet(`/outbound-dashboard/amount-issues?${query}`);
}

export function getOutboundCoverageRange(from:string,to:string):Promise<ApiResponse<OutboundCoverageRange>> {
  return apiGet(`/outbound-coverage?${new URLSearchParams({from,to})}`);
}
export function previewOutboundCoveragePlans(input:CoverageBatchInput):Promise<ApiResponse<CoveragePreview>> {
  return apiPost('/outbound-coverage/plans/preview',{...input});
}
export function saveOutboundCoveragePlans(input:CoverageBatchInput & {expectedVersions:Record<string,number>;catalogToken:string;scopeConfirmed:true}):Promise<ApiResponse<OutboundCoverageRange>> {
  return apiPut('/outbound-coverage/plans/batch',{...input});
}
export function getOutboundCoverageHistory(date:string,beforeVersion?:number):Promise<ApiResponse<CoverageHistory>> {
  return apiGet(`/outbound-coverage/${encodeURIComponent(date)}/history${beforeVersion?`?beforeVersion=${beforeVersion}`:''}`);
}
