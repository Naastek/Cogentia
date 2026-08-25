import writeExcelFile from 'write-excel-file/node';
import type { listOutboundDashboardLines } from './outboundImport.js';

type OutboundReconciliationExportRow = Awaited<ReturnType<typeof listOutboundDashboardLines>>['rows'][number];

function text(value: unknown) {
  return value === undefined || value === null ? '' : String(value);
}

function shopDisplayName(shop: unknown, platform: unknown) {
  const name = text(shop).trim() || '未关联店铺';
  const platformName = text(platform).trim();
  return platformName ? `${name} · ${platformName}` : name;
}

function amountStatusLabel(status: unknown) {
  if (status === 'included') return '已计入';
  if (status === 'package_shared') return '包裹计入一次';
  if (status === 'conflict') return '待处理冲突';
  return '缺少金额';
}

function amountInYuan(value: unknown) {
  return Number.isSafeInteger(value) ? Number(value) / 100 : '';
}

export async function buildOutboundReconciliationWorkbook(
  rows: OutboundReconciliationExportRow[],
  canViewAmounts: boolean
) {
  const sourceHeaders = [...new Set(rows.flatMap((row) => Object.keys(row.sourceValues ?? {})))];
  const header = [
    '出库日期', '仓库', '系统单号', '明细子单号', '店铺 · 平台', '出库单号', '订单号', '快递单号',
    '货品编号', '货品名称', '数量', ...sourceHeaders.map((value) => `原表 · ${value}`),
    '对账项目', '项目更新人', '项目更新时间'
  ];
  if (canViewAmounts) header.push('导入金额', '导入分配金额', '对账金额', '金额差异', '金额状态');
  header.push('来源文件');

  const data = rows.map((row) => {
    const values: Array<string | number> = [
      row.outboundDate,
      row.warehouseName,
      row.systemOrderNo || '',
      row.sourceSubOrderNo || '',
      shopDisplayName(row.shopName, row.shopPlatform),
      row.sourceDocumentNo || '',
      row.orderNo || '',
      row.expressNo || '',
      row.salesUnitCode || row.sourceSkuCode || '',
      row.salesUnitName || row.sourceProductName || '',
      row.quantity,
      ...sourceHeaders.map((sourceHeader) => text(row.sourceValues?.[sourceHeader])),
      row.remarkLabel || '',
      row.remarkUpdatedBy || '',
      row.remarkUpdatedAt || ''
    ];
    if (canViewAmounts) values.push(
      amountInYuan(row.amountCents),
      amountInYuan(row.importedAllocationCents),
      amountInYuan(row.reconciledAmountCents),
      amountInYuan(row.reconciliationDifferenceCents),
      amountStatusLabel(row.amountStatus)
    );
    values.push(row.sourceFilename);
    return values;
  });

  return writeExcelFile([header, ...data], {
    sheet: '月度出库对账',
    columns: header.map((title) => ({ width: Math.max(12, Math.min(28, title.length + 10)) }))
  }).toBuffer();
}

export function outboundReconciliationFilename(month: string) {
  return `月度出库对账_${month}.xlsx`;
}
