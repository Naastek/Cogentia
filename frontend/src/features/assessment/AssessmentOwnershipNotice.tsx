import { useRef, useState } from 'react';
import { acknowledgement, Button, ButtonLink, ConfirmDialog, ContextNote, Disclosure, FeedbackNotice, Icons } from '@ds';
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
      {mayConfirm ? '本月数据已按来源配置对应到当前员工，请核对预览后确认归属。' : '本月数据尚未确认人员归属，请联系管理员在考核中心确认。'}
      {mayConfirm ? <Button variant="secondary" onClick={() => setConfirmation(detail)}>确认本月归属</Button> : null}
    </FeedbackNotice> : null}
    {otherIssues ? <FeedbackNotice tone="warning">
      {otherIssues.length > 100 ? <Disclosure key={detail.id} title="查看归档受阻原因">{otherIssues}</Disclosure> : otherIssues}
      {!otherIssues.includes('来源配置已变化') ? <p>请在飞书补充上述资料，再联系管理员同步。</p> : null}
      {detail.sourceUrl ? <ButtonLink href={detail.sourceUrl} leadingIcon={<Icons.ExternalLink size={16} />} target="_blank" variant="ghost">查看飞书来源</ButtonLink> : null}
    </FeedbackNotice> : null}
    {detail.ownershipConfirmed ? <ContextNote title="本月归属已确认">{detail.employeeName} · {detail.month}。确认记录已保留；来源数据更新后需重新核对。</ContextNote> : null}
    <ConfirmDialog open={!!confirmation} title="确认本月考核归属" description={confirmation ? `请确认预览中的 ${confirmation.month} 考核数据属于「${confirmation.employeeName}」${confirmation.employeeNo ? `（员工编号 ${confirmation.employeeNo}）` : ''}。此次确认仅核实本月数据归属；账号匹配在“考核员工匹配”中设置，评分和权重仍需满足归档条件。` : ''} confirmText="确认归属" loading={saving} cancelDisabled={saving} onConfirm={() => void saveOwnership()} onCancel={() => { if (!savingRef.current) setConfirmation(null); }} />
  </>;
}
