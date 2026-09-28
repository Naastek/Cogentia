import type { AssessmentDocumentDto } from '../../api/services/assessment';

export type AssessmentPreviewMode = 'current' | 'confirmed';

export function isPastShanghaiDate(value: string, now = new Date()) {
  const dateParts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const values = Object.fromEntries(dateParts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  const today = `${values.year}-${values.month}-${values.day}`;
  return value < today;
}

export function canPrepareAssessmentExport(detail: AssessmentDocumentDto, previewMode: AssessmentPreviewMode) {
  const confirmation = detail.confirmation;
  if (!confirmation) return false;
  if (previewMode === 'confirmed') return Boolean(confirmation.confirmedVersion && confirmation.canExportConfirmed);
  return detail.status === 'ready' && confirmation.status === 'confirmed' && detail.canExport;
}
