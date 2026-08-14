import { apiGet, apiPost, apiPut, apiPostBinary } from '../client';
import type { ApiResponse } from '../types';

export type ImportTemplateKind = 'inventory' | 'outbound';
export type ImportAmountGranularity = 'line' | 'package';

export interface ImportTemplateRecord extends Record<string, unknown> {
  id: string;
  templateKey: string;
  version: number;
  name: string;
  kind: ImportTemplateKind;
  status: 'active' | 'archived';
  sourceFilename: string;
  sheetName: string;
  headerRow: number;
  columns: string[];
  fields: Record<string, string>;
  amountGranularity?: ImportAmountGranularity;
  legacyTemplateType?: 'runjia_chuzhou' | 'jingfa_chenzhou';
  createdAt: string;
  createdBy: string;
}

export interface ImportTemplateInspection extends Record<string, unknown> {
  sourceFilename: string;
  fingerprint: string;
  containsData: boolean;
  sheets: Array<{
    name: string;
    headerCandidates: Array<{
      rowNo: number;
      columns: string[];
      recommendedFields: Record<string, string>;
      recommendedAmountGranularity?: ImportAmountGranularity;
      validation?: {
        valid: boolean;
        missing: Array<{ field: string; label: string; expectedColumn: string }>;
        extraColumns: string[];
      };
    }>;
  }>;
  inventoryData?: {
    sheetName: string;
    headerRow: number;
    columns: string[];
    fields: {
      goodsCode: string;
      goodsName: string;
      quantity: string;
    };
    rows: Array<{
      importedGoodsCode: string;
      importedGoodsName: string;
      goodsCode: string;
      goodsName: string;
      quantity: number;
    }>;
  };
}

export interface WarehouseImportTemplateBinding extends Record<string, unknown> {
  warehouseId: string;
  kind: ImportTemplateKind;
  templateId: string;
  bindingVersion: number;
  updatedAt: string;
  updatedBy: string;
  template: ImportTemplateRecord;
}

function fileArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error('模板文件读取失败。')));
    reader.addEventListener('error', () => reject(reader.error ?? new Error('模板文件读取失败。')));
    reader.readAsArrayBuffer(file);
  });
}

export function listImportTemplates(kind?: ImportTemplateKind): Promise<ApiResponse<ImportTemplateRecord[]>> {
  return apiGet(`/import-templates${kind ? `?kind=${encodeURIComponent(kind)}` : ''}`);
}

export async function inspectImportTemplateFile(input: {
  kind: ImportTemplateKind;
  file: File;
  templateId?: string;
}): Promise<ApiResponse<ImportTemplateInspection>> {
  const body = await fileArrayBuffer(input.file);
  const params = new URLSearchParams({ kind: input.kind, sourceFilename: input.file.name });
  if (input.templateId) params.set('templateId', input.templateId);
  return apiPostBinary(`/import-templates/inspect-file?${params.toString()}`, body, input.file.type || 'application/octet-stream');
}

export function createImportTemplate(input: {
  name: string;
  kind: ImportTemplateKind;
  sourceFilename: string;
  sheetName: string;
  headerRow: number;
  columns: string[];
  fields: Record<string, string>;
  amountGranularity?: ImportAmountGranularity;
}): Promise<ApiResponse<ImportTemplateRecord>> {
  return apiPost('/import-templates', input);
}

export function getWarehouseImportTemplateBinding(
  warehouseId: string,
  kind: ImportTemplateKind
): Promise<ApiResponse<WarehouseImportTemplateBinding | null>> {
  return apiGet(`/inventory/warehouses/${encodeURIComponent(warehouseId)}/import-template-bindings/${kind}`);
}

export function bindWarehouseImportTemplate(
  warehouseId: string,
  kind: ImportTemplateKind,
  input: { templateId: string; expectedVersion?: number }
): Promise<ApiResponse<WarehouseImportTemplateBinding>> {
  return apiPut(`/inventory/warehouses/${encodeURIComponent(warehouseId)}/import-template-bindings/${kind}`, input);
}

export function updateWarehouseImportTemplate(
  warehouseId: string,
  kind: ImportTemplateKind,
  input: {
    expectedBindingVersion: number;
    name: string;
    sourceFilename: string;
    sheetName: string;
    headerRow: number;
    columns: string[];
    fields: Record<string, string>;
    amountGranularity?: ImportAmountGranularity;
  }
): Promise<ApiResponse<WarehouseImportTemplateBinding>> {
  return apiPut(`/inventory/warehouses/${encodeURIComponent(warehouseId)}/import-templates/${kind}/current`, input);
}
