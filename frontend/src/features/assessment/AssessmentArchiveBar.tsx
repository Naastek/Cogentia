import type { AssessmentDocumentDto } from '../../api/services/assessment';

export function AssessmentArchiveBar({ detail }: { detail: AssessmentDocumentDto }) {
  const selected = detail.selectedArchiveVersion;
  const historical = selected != null && (detail.archive?.status !== 'archived' || selected !== detail.archive.version);
  return <section aria-label="归档状态" className="assessment-archive-bar">
    <span className="assessment-archive-bar__status">{selected != null ? `归档 V${selected}` : !detail.archive ? '归档状态不可用' : detail.archive.status === 'archived' ? '已归档' : '未归档'}</span>
    {historical ? <span>历史归档，内容保留不变</span> : detail.archive?.status === 'archived' ? <span>已保存，飞书同步不会覆盖</span> : null}
  </section>;
}
