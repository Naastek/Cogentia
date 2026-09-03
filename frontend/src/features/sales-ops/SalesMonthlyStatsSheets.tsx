import { DataTable, type Column } from '@ds';
import type { SalesMonthlyStatsSheet } from '../../api/services/salesMonthlyStats';

const sheetColumns: Array<Column<SalesMonthlyStatsSheet>> = [
  { key: 'sheetName', title: '工作表', minWidth: 160 },
  { key: 'lastRowNo', title: '合计行', width: 110, align: 'right', render: (row) => `第 ${row.lastRowNo} 行` },
  { key: 'amount', title: '金额', width: 160, align: 'right' }
];

export function SalesMonthlyStatsSheetOrder({
  sheets,
  grossAmount,
  emptyDescription,
  preferenceKey
}: {
  sheets: SalesMonthlyStatsSheet[];
  grossAmount: string;
  emptyDescription: string;
  preferenceKey: string;
}) {
  return (
    <div className="sales-monthly-stats__order">
      <DataTable
        columns={sheetColumns}
        density="compact"
        emptyState={{ title: '没有可用工作表', description: emptyDescription }}
        fit="content"
        preferenceKey={preferenceKey}
        rowKey="sheetName"
        rows={sheets}
      />
      <div className="sales-monthly-stats__order-total">
        <span>全部工作表合计</span>
        <strong>总销售额 {grossAmount}</strong>
      </div>
    </div>
  );
}
