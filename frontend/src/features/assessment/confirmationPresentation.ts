import type { AssessmentDocumentDto } from '../../api/services/assessment';

export type AssessmentPreviewMode = 'current' | 'confirmed';

export function canPrepareAssessmentExport(detail: AssessmentDocumentDto, previewMode: AssessmentPreviewMode) {
  const confirmation = detail.confirmation;
  if (!confirmation) return false;
  if (previewMode === 'confirmed') return Boolean(confirmation.confirmedVersion && confirmation.canExportConfirmed);
  return detail.status === 'ready' && confirmation.status === 'confirmed' && detail.canExport;
}
