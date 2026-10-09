import { apiGet, apiPost, apiPut } from '../client';
import type { ApiResponse } from '../types';

export type AssessmentDocumentStatus = 'draft' | 'ready';
export type FeishuSyncStatus = 'idle' | 'success' | 'partial' | 'failed' | 'running';

export interface AssessmentDocumentListItem {
  scopes?: string[];
  reportDepth?: number | null;
  reportPath?: string[];
  id: string;
  employeeId: string;
  employeeName: string;
  month: string;
  department: string | null;
  position: string | null;
  status: AssessmentDocumentStatus;
  score: number | null;
  qualified: boolean | null;
  updatedAt: string;
  archiveVersion: number | null;
  canExport: boolean;
  archive?: AssessmentArchiveState;
}

export interface AssessmentArchiveState {
  status: 'unarchived' | 'archived';
  version: number | null;
  archivedAt: string | null;
  canArchive: boolean;
  canRefresh: boolean;
  contentVersion: string;
}

export interface AssessmentArchiveVersion {
  version: number;
  archivedAt: string;
  archivedBy: string | null;
}

export interface AssessmentDocumentDto extends AssessmentDocumentListItem {
  readinessMessage?: string;
  sourceUrl?: string | null;
  employeeNo: string | null;
  hireDate: string | null;
  sourceUpdatedAt: string | null;
  previewHtml: string;
  archives?: AssessmentArchiveVersion[];
  selectedArchiveVersion?: number | null;
}

export interface FeishuSourceBinding {
  personRecordId: string;
  detailTableId: string;
  /** Required while the source summary table has no employee relation field. */
  summaryRecordIds?: string[];
  /** Optional when monthly periods are stored independently from employee records. */
  periodRecordIds?: string[];
}

export interface FeishuIntegrationDto {
  configured: boolean;
  enabled: boolean;
  appId: string | null;
  appSecretConfigured: boolean;
  sourceUrl: string | null;
  peopleTableId: string | null;
  periodTableId: string | null;
  summaryTableId: string | null;
  bindings: FeishuSourceBinding[];
  revision: number;
  lastSyncedAt: string | null;
  lastSyncStatus: FeishuSyncStatus | null;
  lastSyncMessage: string | null;
  writesEnabled: boolean;
  syncIntervalMinutes: number;
}

export interface SaveFeishuIntegrationInput extends Record<string, unknown> {
  enabled: boolean;
  appId: string;
  appSecret?: string;
  sourceUrl: string;
  peopleTableId: string;
  periodTableId: string;
  summaryTableId: string;
  bindings: FeishuSourceBinding[];
  expectedRevision: number;
}

export interface FeishuSyncResult {
  syncedAt: string;
  employeeCount: number;
  documentCount: number;
  warnings: string[];
}

export interface AssessmentSourcePerson {
  monthIssues?: { month: string; message: string }[];
  id: string;
  personRecordId: string;
  name: string;
  employeeNo: string | null;
  department: string | null;
  position: string | null;
  detailTableId: string | null;
  detailTableName: string | null;
  detailUrl: string | null;
  status: 'ready' | 'needs-attention';
  message: string | null;
  documentCount: number;
}

export interface AssessmentSourceStatusDto {
  configured: boolean;
  enabled: boolean;
  writesEnabled: boolean;
  lastSyncedAt: string | null;
  lastSyncStatus: FeishuSyncStatus | null;
  lastSyncMessage: string | null;
  sourceUrl: string | null;
  peopleTableId: string | null;
  syncIntervalMinutes: number | null;
  mappingMode: 'people-table' | 'legacy';
  sources: AssessmentSourcePerson[];
}

export interface AssessmentBinding {
  id: string;
  accountUserId: string;
  employeeId: string;
  employeeName: string;
  employeeNo: string | null;
  active: boolean;
}

export interface AssessmentBindingAccount {
  id: string;
  name: string;
  active: boolean;
  canViewAssessment: boolean;
  canViewAll: boolean;
  canViewDirectReports?: boolean;
  canViewAllReports?: boolean;
}

export interface AssessmentBindingEmployee {
  id: string;
  name: string;
  employeeNo: string | null;
  department: string | null;
  position: string | null;
}

export interface AssessmentBindingsDto {
  bindings: AssessmentBinding[];
  accounts: AssessmentBindingAccount[];
  employees: AssessmentBindingEmployee[];
}

export interface SaveAssessmentBindingInput extends Record<string, unknown> {
  accountUserId: string;
  employeeId: string;
  active: boolean;
  expectedBinding: { employeeId: string; active: boolean } | null;
}

export interface AssessmentExportDto {
  html: string;
  fileName: string;
  version: number;
}

export function listAssessmentDocuments(): Promise<ApiResponse<AssessmentDocumentListItem[]>> {
  return apiGet('/assessment/documents');
}

export function getAssessmentDocument(documentId: string, archiveVersion?: number): Promise<ApiResponse<AssessmentDocumentDto>> {
  return apiGet(`/assessment/documents/${encodeURIComponent(documentId)}${archiveVersion === undefined ? '' : `?archiveVersion=${archiveVersion}`}`);
}

export function exportAssessmentDocument(documentId: string, archiveVersion?: number): Promise<ApiResponse<AssessmentExportDto>> {
  return apiPost(`/assessment/documents/${encodeURIComponent(documentId)}/export`, archiveVersion === undefined ? {} : { archiveVersion });
}

export function archiveAssessmentDocument(documentId: string, expectedVersion: string): Promise<ApiResponse<AssessmentExportDto>> {
  return apiPost(`/assessment/documents/${encodeURIComponent(documentId)}/archive`, { expectedVersion });
}

export function refreshAssessmentDocument(documentId: string, expectedVersion: string): Promise<ApiResponse<AssessmentDocumentDto>> {
  return apiPost(`/assessment/documents/${encodeURIComponent(documentId)}/refresh`, { expectedVersion });
}

export function getFeishuIntegration(): Promise<ApiResponse<FeishuIntegrationDto>> {
  return apiGet('/integration/feishu');
}

export function saveFeishuIntegration(input: SaveFeishuIntegrationInput): Promise<ApiResponse<FeishuIntegrationDto>> {
  return apiPut('/integration/feishu', input);
}

export function syncFeishuIntegration(): Promise<ApiResponse<FeishuSyncResult>> {
  return apiPost('/integration/feishu/sync', {});
}

export function getAssessmentSourceStatus(): Promise<ApiResponse<AssessmentSourceStatusDto>> {
  return apiGet('/assessment/source-status');
}

export function syncAssessmentSources(): Promise<ApiResponse<FeishuSyncResult>> {
  return apiPost('/assessment/sync', {});
}

export function getAssessmentBindings(): Promise<ApiResponse<AssessmentBindingsDto>> {
  return apiGet('/assessment/bindings');
}

export function saveAssessmentBinding(input: SaveAssessmentBindingInput): Promise<ApiResponse<AssessmentBindingsDto>> {
  return apiPut('/assessment/bindings', input);
}
