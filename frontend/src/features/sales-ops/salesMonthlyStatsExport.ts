import writeExcelFile from 'write-excel-file/browser';
import {
  fetchSalesMonthlyStatsPersonSourceFile,
  type SalesMonthlyStatsOverview,
  type SalesMonthlyStatsPerson
} from '../../api/services/salesMonthlyStats';

type CellValue = string | number | null;

function cell(val: unknown): CellValue {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return val;
  const str = String(val).trim();
  const num = Number(str.replace(/,/g, ''));
  return !isNaN(num) && str !== '' ? num : str;
}

export async function exportPersonMonthlyStatsXlsx(person: SalesMonthlyStatsPerson, settlementMonth: string) {
  const rows: CellValue[][] = [
    [`【${person.salespersonName}】${settlementMonth} 销售月度明细`],
    [`来源文件: ${person.sourceFilename}`, `工作表数: ${person.sheets.length}`],
    [
      `总销售额: ¥${person.grossAmount}`,
      `总销量: ${person.totalQuantity}`,
      `费用净额: ¥${person.feeNetAmount}`,
      `提成底数: ¥${person.commissionAmount}`
    ],
    [],
    ['工作表明细'],
    ['序号', '工作表名称', '合计行', '销售数量', '销售金额 (¥)']
  ];

  person.sheets.forEach((sheet, index) => {
    rows.push([
      index + 1,
      sheet.sheetName,
      `第 ${sheet.lastRowNo} 行`,
      cell(sheet.quantity),
      cell(sheet.amount)
    ]);
  });

  // 工作表合计
  rows.push([
    '合计',
    '全部工作表合计',
    '-',
    cell(person.totalQuantity),
    cell(person.grossAmount)
  ]);

  if (person.fees && person.fees.length > 0) {
    rows.push([]);
    rows.push(['加减费用调整']);
    rows.push(['序号', '费用名称', '调整方向', '金额 (¥)', '备注', '凭证附件数']);
    person.fees.forEach((fee, index) => {
      rows.push([
        index + 1,
        fee.label,
        fee.direction === 'add' ? '加 (+)' : '减 (-)',
        cell(fee.amount),
        fee.note || '无',
        fee.attachments ? fee.attachments.length : 0
      ]);
    });
    rows.push([
      '合计',
      '费用调整净额',
      '-',
      cell(person.feeNetAmount),
      '-',
      '-'
    ]);
  }

  const filename = `${settlementMonth}_${person.salespersonName}_销售明细.xlsx`;
  await writeExcelFile(rows, {
    sheet: '销售明细与核算',
    columns: [
      { width: 8 },
      { width: 28 },
      { width: 14 },
      { width: 18 },
      { width: 20 },
      { width: 14 }
    ]
  }).toFile(filename);
}

export async function exportMonthOverviewXlsx(overview: SalesMonthlyStatsOverview) {
  const rows: CellValue[][] = [
    [`${overview.settlementMonth} 销售月度统计全员汇总`],
    [
      `统计人数: ${overview.summary.personCount} 人`,
      `全月总销售额: ¥${overview.summary.grossAmount}`,
      `全月销售总数量: ${overview.summary.totalQuantity}`,
      `全月费用净额: ¥${overview.summary.feeNetAmount}`
    ],
    [],
    ['序号', '销售人员', '来源文件', '工作表数', '销售总数量', '总销售额 (¥)', '费用调整净额 (¥)', '提成计算底数 (¥)']
  ];

  overview.people.forEach((person, index) => {
    rows.push([
      index + 1,
      person.salespersonName,
      person.sourceFilename,
      person.sheets.length,
      cell(person.totalQuantity),
      cell(person.grossAmount),
      cell(person.feeNetAmount),
      cell(person.commissionAmount)
    ]);
  });

  // 全员总计行
  rows.push([
    '总计',
    `全员 (${overview.summary.personCount} 人)`,
    '-',
    overview.people.reduce((sum, p) => sum + p.sheets.length, 0),
    cell(overview.summary.totalQuantity),
    cell(overview.summary.grossAmount),
    cell(overview.summary.feeNetAmount),
    cell(overview.summary.commissionAmount)
  ]);

  const filename = `${overview.settlementMonth}_销售月度全员汇总.xlsx`;
  await writeExcelFile(rows, {
    sheet: '全员月度汇总',
    columns: [
      { width: 8 },
      { width: 16 },
      { width: 26 },
      { width: 12 },
      { width: 18 },
      { width: 20 },
      { width: 20 },
      { width: 22 }
    ]
  }).toFile(filename);
}

function triggerBlobDownload(blob: Blob, filename: string) {
  if (typeof window === 'undefined' || typeof window.URL?.createObjectURL !== 'function') {
    return;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export async function downloadPersonMonthlyStatsFile(
  person: SalesMonthlyStatsPerson,
  settlementMonth: string
): Promise<{ sourceRetained: boolean; filename: string }> {
  try {
    const blob = await fetchSalesMonthlyStatsPersonSourceFile(person.id);
    const filename = person.sourceFilename || `${person.salespersonName}_${settlementMonth}_销量附件.xlsx`;
    triggerBlobDownload(blob, filename);
    return { sourceRetained: true, filename };
  } catch {
    await exportPersonMonthlyStatsXlsx(person, settlementMonth);
    return { sourceRetained: false, filename: `${settlementMonth}_${person.salespersonName}_销售明细.xlsx` };
  }
}

