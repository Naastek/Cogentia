import { ButtonLink, DataTable, Icons, StatusBadge, type Column } from '@ds';
import type { AssessmentSourcePerson } from '../../api/services/assessment';

type SourceRow = AssessmentSourcePerson & Record<string, unknown>;

function personSubtitle(row: AssessmentSourcePerson) {
  return [row.employeeNo, row.department, row.position].filter(Boolean).join(' · ');
}

export function SourcePeopleTable({ rows, preferenceKey }: { rows: AssessmentSourcePerson[]; preferenceKey: string }) {
  const columns: Column<SourceRow>[] = [
    {
      key: 'name', title: '人员', minWidth: 180, frozen: 'left', render: (row) => <div>
        <strong>{row.name}</strong>
        {personSubtitle(row) ? <div className="ds-value ds-value--muted">{personSubtitle(row)}</div> : null}
      </div>
    },
    {
      key: 'detailTableName', title: '绩效明细表', minWidth: 200, render: (row) => row.detailUrl
        ? <ButtonLink href={row.detailUrl} leadingIcon={<Icons.ExternalLink size={16} />} target="_blank" variant="ghost">{row.detailTableName ?? '打开明细表'}</ButtonLink>
        : row.detailTableName ?? '未填写'
    },
    { key: 'documentCount', title: '已生成文档', align: 'right', minWidth: 120, type: 'quantity', render: (row) => `${row.documentCount} 份` },
    { key: 'status', title: '来源状态', minWidth: 132, render: (row) => <StatusBadge label={row.status === 'ready' ? '可同步' : '需处理'} status={row.status === 'ready' ? 'success' : 'pending'} /> },
    { key: 'message', title: '说明', minWidth: 240, render: (row) => row.message ?? '人员配置已关联绩效明细表。' }
  ];

  return <DataTable<SourceRow>
    columns={columns}
    density="compact"
    emptyState={{ title: '人员配置中尚无来源人员', description: '请在飞书人员配置中填写每人的绩效明细表链接。' }}
    preferenceKey={preferenceKey}
    rowKey="id"
    rows={rows as SourceRow[]}
    toolbar={{ densityToggle: true }}
  />;
}
