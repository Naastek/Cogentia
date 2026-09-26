import { ButtonLink, Disclosure, FeedbackNotice, Icons } from '@ds';
import type { AssessmentDocumentDto } from '../../api/services/assessment';

const missingOwnership = '月度汇总缺少人员关联或员工编号，不能正式归档';

export function AssessmentReadinessNotice({ detail }: { detail: AssessmentDocumentDto }) {
  const sourceMessage = detail.readinessMessage ?? '';
  if (!sourceMessage) return null;
  const missingSource = sourceMessage.includes(missingOwnership);
  const message = sourceMessage.replaceAll(missingOwnership, '考核来源对应关系缺失，请管理员检查来源配置。');
  return <FeedbackNotice tone="warning">
    {message.length > 100 ? <Disclosure key={detail.id} title="查看归档受阻原因">{message}</Disclosure> : message}
    {!missingSource && !message.includes('来源配置已变化') ? <p>请在飞书补充上述资料，再联系管理员同步。</p> : null}
    {detail.sourceUrl ? <ButtonLink href={detail.sourceUrl} leadingIcon={<Icons.ExternalLink size={16} />} target="_blank" variant="ghost">查看飞书来源</ButtonLink> : null}
  </FeedbackNotice>;
}
