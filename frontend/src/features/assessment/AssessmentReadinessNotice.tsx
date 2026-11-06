import { useState } from 'react';
import { Button, ButtonLink, DetailDrawer, Icons } from '@ds';
import type { AssessmentDocumentDto } from '../../api/services/assessment';

const missingOwnership = '月度汇总缺少人员关联或员工编号，不能正式归档';

export function AssessmentReadinessNotice({ detail }: { detail: AssessmentDocumentDto }) {
  const [open, setOpen] = useState(false);
  const sourceMessage = detail.readinessMessage ?? '';
  if (!sourceMessage) return null;
  const missingSource = sourceMessage.includes(missingOwnership);
  const message = sourceMessage.replaceAll(missingOwnership, '考核来源对应关系缺失，请管理员检查来源配置。');
  const issues = new Map<string, Set<string>>();
  // Only merge the server's known metric issue format; keep other reasons intact.
  for (const reason of message.split('；').map(value => value.trim()).filter(Boolean)) {
    const metric = /^“(.+)”(尚未评分|缺少加权分)$/.exec(reason);
    const name = metric?.[1] ?? reason;
    const values = issues.get(name) ?? new Set<string>();
    if (metric) values.add(metric[2]);
    issues.set(name, values);
  }
  return <>
    <Button onClick={() => setOpen(true)} variant="ghost">查看归档受阻原因</Button>
    <DetailDrawer open={open} onClose={() => setOpen(false)} title="归档受阻原因" subtitle={`${detail.employeeName} · ${detail.month}`} width="md">
      <div className="assessment-readiness">
        <p className="assessment-readiness__guidance">{missingSource ? '请联系管理员检查来源配置，再重新同步。' : message.includes('来源配置已变化') ? '请先重新拉取该月份飞书数据。' : '请在飞书补充以下资料，再联系管理员同步。'}</p>
        <ul className="assessment-readiness__issues">
          {[...issues].map(([name, values]) => <li key={name}><span>{name}</span>{values.size > 0 ? <span className="assessment-readiness__missing">{[...values].join('、')}</span> : null}</li>)}
        </ul>
        {detail.sourceUrl ? <ButtonLink href={detail.sourceUrl} leadingIcon={<Icons.ExternalLink size={16} />} target="_blank" variant="secondary">查看飞书来源</ButtonLink> : null}
      </div>
    </DetailDrawer>
  </>;
}
