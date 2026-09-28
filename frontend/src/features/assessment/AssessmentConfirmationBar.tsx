import { ActionGroup, Button, ContextNote, DatePicker, FormField, SegmentedControl } from '@ds';
import type { AssessmentDocumentConfirmation, AssessmentDocumentDto, AssessmentMonthlyDeadlineDto } from '../../api/services/assessment';

import type { AssessmentPreviewMode } from './confirmationPresentation';

function confirmationText(confirmation: AssessmentDocumentConfirmation | undefined) {
  if (!confirmation) return '确认状态暂不可用，不能准备正式打印。';
  if (confirmation.status === 'unconfigured') return '本月尚未设置确认截止日期。';
  if (confirmation.status === 'pending') return '等待员工确认当前考核内容。';
  if (confirmation.status === 'changed') return '当前内容与上次已确认版本不同，请重新确认后再打印新版。';
  if (confirmation.status === 'confirmed') return '员工已确认当前考核内容。';
  return confirmation.confirmedVersion ? '确认窗口已关闭，已冻结最后确认版本。' : '本月已截止，员工尚未确认，不能打印。';
}

function confirmationTimeLabel(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function AssessmentConfirmationBar({
  detail,
  previewMode,
  onPreviewModeChange,
  canManageDeadline,
  deadline,
  deadlineDraft,
  deadlineLoading,
  deadlineSaving,
  deadlineError,
  onDeadlineDraftChange,
  onSaveDeadline,
  onConfirm,
  confirming
}: {
  detail: AssessmentDocumentDto;
  previewMode: AssessmentPreviewMode;
  onPreviewModeChange: (mode: AssessmentPreviewMode) => void;
  canManageDeadline: boolean;
  deadline: AssessmentMonthlyDeadlineDto | null;
  deadlineDraft: string;
  deadlineLoading: boolean;
  deadlineSaving: boolean;
  deadlineError: string | null;
  onDeadlineDraftChange: (value: string) => void;
  onSaveDeadline: () => void;
  onConfirm: () => void;
  confirming: boolean;
}) {
  const confirmation = detail.confirmation;
  const canShowConfirmed = Boolean(confirmation?.status === 'changed' && confirmation.confirmedVersion && detail.confirmedPreviewHtml);
  const canConfirm = confirmation?.canConfirm === true;
  const closed = deadline?.status === 'closed';

  return <section aria-label="员工确认" className="assessment-confirmation-bar">
    <div className="assessment-confirmation-bar__summary">
      <strong>员工确认</strong>
      <span>{confirmationText(confirmation)}</span>
      <small>截止日期：{confirmation?.deadline ?? '未设置'}</small>
      {confirmationTimeLabel(confirmation?.confirmedAt ?? null) ? <small>{confirmation?.status === 'changed' ? '上次确认' : '确认时间'}：{confirmationTimeLabel(confirmation?.confirmedAt ?? null)}</small> : null}
    </div>
    {canShowConfirmed ? <SegmentedControl ariaLabel="考核预览版本" options={[{ value: 'current', label: '当前内容' }, { value: 'confirmed', label: '已确认版本' }]} onValueChange={(value) => onPreviewModeChange(value as AssessmentPreviewMode)} value={previewMode} /> : null}
    {canConfirm ? <Button loading={confirming} loadingLabel="正在确认" onClick={onConfirm} variant="primary">确认当前考核</Button> : null}
    {canManageDeadline ? <div className="assessment-confirmation-bar__deadline">
      <FormField hint={deadlineError ?? (deadlineLoading ? '正在读取截止设置。' : closed ? '确认窗口已关闭，不能延长或重开。' : deadline?.deadline ? `当前截止日期：${deadline.deadline}` : '未设置截止日期。')} label="本月确认截止">
        <DatePicker ariaLabel="本月确认截止" disabled={deadlineLoading || deadlineSaving || closed} onValueChange={onDeadlineDraftChange} value={deadlineDraft} />
      </FormField>
      <ActionGroup><Button disabled={!deadlineDraft || deadlineLoading || deadlineSaving || closed} loading={deadlineSaving} loadingLabel="正在保存" onClick={onSaveDeadline} variant="secondary">保存截止日期</Button></ActionGroup>
    </div> : null}
    {confirmation?.status === 'changed' && previewMode === 'confirmed' ? <ContextNote>正在查看上次已确认版本；打印会使用该版本。</ContextNote> : null}
  </section>;
}
