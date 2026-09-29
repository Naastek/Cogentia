import { ContextNote, SegmentedControl } from '@ds';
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
}: {
  detail: AssessmentDocumentDto;
  previewMode: AssessmentPreviewMode;
  onPreviewModeChange: (mode: AssessmentPreviewMode) => void;
}) {
  const confirmation = detail.confirmation;
  const canShowConfirmed = Boolean(confirmation?.status === 'changed' && confirmation.confirmedVersion && detail.confirmedPreviewHtml);
  return <section aria-label="员工确认" className="assessment-confirmation-bar">
    <span className="assessment-confirmation-bar__status">{confirmationText(confirmation)}</span>
    {canShowConfirmed ? <SegmentedControl ariaLabel="考核预览版本" options={[{ value: 'current', label: '当前内容' }, { value: 'confirmed', label: '已确认版本' }]} onValueChange={(value) => onPreviewModeChange(value as AssessmentPreviewMode)} value={previewMode} /> : null}
    {confirmation?.status === 'changed' && previewMode === 'confirmed' ? <ContextNote>正在查看上次已确认版本；打印会使用该版本。</ContextNote> : null}
  </section>;
}
