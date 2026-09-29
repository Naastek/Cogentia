import { Button, ContextNote, SegmentedControl } from '@ds';
import type { AssessmentDocumentConfirmation, AssessmentDocumentDto } from '../../api/services/assessment';

import type { AssessmentPreviewMode } from './confirmationPresentation';

function confirmationText(confirmation: AssessmentDocumentConfirmation | undefined) {
  if (!confirmation) return '状态不可用';
  if (confirmation.status === 'pending' || confirmation.status === 'unconfigured') return '未确认';
  if (confirmation.status === 'changed') return '需重新确认';
  if (confirmation.status === 'confirmed') return '已确认';
  return confirmation.confirmedVersion ? '已确认' : '已截止，未确认';
}

export function AssessmentConfirmationBar({
  detail,
  previewMode,
  onPreviewModeChange,
  onConfirm,
  confirming
}: {
  detail: AssessmentDocumentDto;
  previewMode: AssessmentPreviewMode;
  onPreviewModeChange: (mode: AssessmentPreviewMode) => void;
  onConfirm: () => void;
  confirming: boolean;
}) {
  const confirmation = detail.confirmation;
  const canShowConfirmed = Boolean(confirmation?.status === 'changed' && confirmation.confirmedVersion && detail.confirmedPreviewHtml);
  const canConfirm = confirmation?.canConfirm === true;

  return <section aria-label="员工确认" className="assessment-confirmation-bar">
    <dl className="assessment-confirmation-bar__summary">
      <div><dt>确认</dt><dd>{confirmationText(confirmation)}</dd></div>
      <div><dt>截止日期</dt><dd>{confirmation?.deadline ?? '—'}</dd></div>
      <div><dt>归档</dt><dd>{detail.archiveVersion ? `V${detail.archiveVersion}` : '未归档'}</dd></div>
    </dl>
    {canShowConfirmed ? <SegmentedControl ariaLabel="考核预览版本" options={[{ value: 'current', label: '当前内容' }, { value: 'confirmed', label: '已确认版本' }]} onValueChange={(value) => onPreviewModeChange(value as AssessmentPreviewMode)} value={previewMode} /> : null}
    {canConfirm ? <Button loading={confirming} loadingLabel="正在确认" onClick={onConfirm} variant="primary">{`确认 ${detail.month} 考核`}</Button> : null}
    {confirmation?.status === 'changed' && previewMode === 'confirmed' ? <ContextNote>正在查看上次已确认版本；打印会使用该版本。</ContextNote> : null}
  </section>;
}
