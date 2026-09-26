import { useRef, useState } from 'react';
import { acknowledgement, Button, ButtonLink, ConfirmDialog, Disclosure, FeedbackNotice, Icons } from '@ds';
import { confirmAssessmentOwnership, type AssessmentDocumentDto } from '../../api/services/assessment';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { beginAppOperation } from '../../app/feedbackAdapter';

const missingOwnership = '月度汇总缺少人员关联或员工编号，不能正式归档';

export function AssessmentOwnershipNotice({ detail, canManage, onConfirmed }: {
  detail: AssessmentDocumentDto;
  canManage: boolean;
  onConfirmed: (updated: AssessmentDocumentDto) => void;
}) {
  const [confirmation, setConfirmation] = useState<AssessmentDocumentDto | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const message = detail.readinessMessage ?? '';
  const needsOwnership = message.includes(missingOwnership);
  const otherIssues = needsOwnership ? message.split('；').filter(issue => issue && issue !== missingOwnership).join('；') : message;
  const mayConfirm = canManage && !!detail.ownershipConfirmation;

  async function saveOwnership() {
    const target = confirmation?.ownershipConfirmation;
    if (!confirmation || !target || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const operation = beginAppOperation('正在确认本月归属…');
    try {
      const response = await confirmAssessmentOwnership(confirmation.id, {
        employeeId: target.employeeId,
        expectedFingerprint: target.expectedFingerprint,
        expectedRevision: target.expectedRevision
      });
      setConfirmation(null);
      operation.update({ message: '本月考核归属已确认。', tone: 'success' });
      onConfirmed(response.data);
    } catch (cause) {
      operation.dismiss();
      setConfirmation(null);
      acknowledgement.error(getApiErrorMessage(cause, '归属确认未保存，请刷新文档后重试。'), { title: '未能确认归属' });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return <>
    {needsOwnership ? <FeedbackNotice tone="warning">
      {mayConfirm ? '请核对本月考核员工。' : '考核员工待核对，请联系管理员。'}
      {mayConfirm ? <Button variant="secondary" onClick={() => setConfirmation(detail)}>核对员工</Button> : null}
    </FeedbackNotice> : null}
    {otherIssues ? <FeedbackNotice tone="warning">
      {otherIssues.length > 100 ? <Disclosure key={detail.id} title="查看归档受阻原因">{otherIssues}</Disclosure> : otherIssues}
      {!otherIssues.includes('来源配置已变化') ? <p>请在飞书补充上述资料，再联系管理员同步。</p> : null}
      {detail.sourceUrl ? <ButtonLink href={detail.sourceUrl} leadingIcon={<Icons.ExternalLink size={16} />} target="_blank" variant="ghost">查看飞书来源</ButtonLink> : null}
    </FeedbackNotice> : null}
    <ConfirmDialog open={!!confirmation} title="核对考核员工" description={confirmation ? `${confirmation.month} 的考核员工是「${confirmation.employeeName}」${confirmation.employeeNo ? `（${confirmation.employeeNo}）` : ''}？` : ''} confirmText="确认" loading={saving} cancelDisabled={saving} onConfirm={() => void saveOwnership()} onCancel={() => { if (!savingRef.current) setConfirmation(null); }} />
  </>;
}
