import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AssessmentDocumentDto } from '../../api/services/assessment';
import { AssessmentReadinessNotice } from './AssessmentReadinessNotice';

const detail: AssessmentDocumentDto = {
  id: 'doc-a', employeeId: 'a'.repeat(64), employeeName: '考核员工甲', employeeNo: 'A001',
  month: '2026-09', department: '销售', position: '销售专员', status: 'ready', score: 90,
  qualified: true, updatedAt: '', sourceUpdatedAt: '', archiveVersion: null, canExport: true,
  hireDate: null, previewHtml: '', readinessMessage: ''
};

describe('考核归档提示', () => {
  it('renders no extra notice or confirmation for an identified employee', () => {
    const { container } = render(<AssessmentReadinessNotice detail={detail} />);
    expect(container).toBeEmptyDOMElement();
  });
  it('keeps real source conflicts visible without asking users to confirm the employee again', () => {
    render(<AssessmentReadinessNotice detail={{ ...detail, readinessMessage: '月度汇总缺少人员关联或员工编号，不能正式归档；权重合计不是 100%' }} />);
    fireEvent.click(screen.getByRole('button', { name: '查看归档受阻原因' }));
    expect(screen.getByText(/考核来源对应关系缺失/)).toBeInTheDocument();
    expect(screen.getByText(/权重合计不是 100%/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /核对|确认/ })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
  it('preserves other archive checks and the authorized source link', () => {
    render(<AssessmentReadinessNotice detail={{ ...detail, readinessMessage: '权重合计不是 100%', sourceUrl: 'https://example.feishu.cn/base/example' }} />);
    fireEvent.click(screen.getByRole('button', { name: '查看归档受阻原因' }));
    expect(screen.getByText('权重合计不是 100%')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '查看飞书来源' })).toHaveAttribute('href', 'https://example.feishu.cn/base/example');
  });
});
