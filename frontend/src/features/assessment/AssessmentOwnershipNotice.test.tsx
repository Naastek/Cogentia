import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmAssessmentOwnership, type AssessmentDocumentDto } from '../../api/services/assessment';
import { AssessmentOwnershipNotice } from './AssessmentOwnershipNotice';

vi.mock('../../api/services/assessment', () => ({ confirmAssessmentOwnership: vi.fn() }));
const detail: AssessmentDocumentDto = {
  id: 'doc-a', employeeId: 'a'.repeat(64), employeeName: '考核员工甲', employeeNo: 'A001',
  month: '2026-09', department: '销售', position: '销售专员', status: 'draft', score: 90,
  qualified: true, updatedAt: '', sourceUpdatedAt: '', archiveVersion: null, canExport: false,
  hireDate: null, previewHtml: '', readinessMessage: '月度汇总缺少人员关联或员工编号，不能正式归档；权重合计不是 100%',
  ownershipConfirmation: { employeeId: 'a'.repeat(64), employeeName: '考核员工甲', month: '2026-09', expectedFingerprint: 'f'.repeat(64), expectedRevision: 3 }
};

beforeEach(() => vi.resetAllMocks());
describe('本月归属确认', () => {
  it('renders no notice or extra action for an already verified document', () => {
    const { container } = render(<AssessmentOwnershipNotice detail={{ ...detail, readinessMessage: '', ownershipConfirmation: null, ownershipConfirmed: true }} canManage onConfirmed={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
  it('requires explicit review of employee/month and prevents duplicate writes while preserving other issues', async () => {
    let finish!: (value: { data: AssessmentDocumentDto }) => void;
    vi.mocked(confirmAssessmentOwnership).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const onConfirmed = vi.fn();
    render(<AssessmentOwnershipNotice detail={detail} canManage onConfirmed={onConfirmed} />);
    fireEvent.click(screen.getByRole('button', { name: '核对员工' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('2026-09');
    expect(screen.getByRole('dialog')).toHaveTextContent('考核员工甲');
    expect(confirmAssessmentOwnership).not.toHaveBeenCalled();
    const save = screen.getByRole('button', { name: '确认' });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(confirmAssessmentOwnership).toHaveBeenCalledTimes(1);
    expect(confirmAssessmentOwnership).toHaveBeenCalledWith('doc-a', { employeeId: detail.employeeId, expectedFingerprint: 'f'.repeat(64), expectedRevision: 3 });
    expect(screen.getByText('权重合计不是 100%')).toBeInTheDocument();
    finish({ data: { ...detail, ownershipConfirmed: true } });
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith(expect.objectContaining({ id: 'doc-a', ownershipConfirmed: true })));
  });

  it('keeps normal employees out of the confirmation action even if the payload contains a candidate', () => {
    render(<AssessmentOwnershipNotice detail={detail} canManage={false} onConfirmed={vi.fn()} />);
    expect(screen.queryByRole('button', { name: '核对员工' })).not.toBeInTheDocument();
    expect(screen.getByText(/请联系管理员/)).toBeInTheDocument();
  });

  it('does not refresh or imply success after a stale confirmation is rejected', async () => {
    vi.mocked(confirmAssessmentOwnership).mockRejectedValue(new Error('数据已变化，请刷新'));
    const onConfirmed = vi.fn();
    render(<AssessmentOwnershipNotice detail={detail} canManage onConfirmed={onConfirmed} />);
    fireEvent.click(screen.getByRole('button', { name: '核对员工' }));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '核对考核员工' })).not.toBeInTheDocument());
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '核对员工' })).toBeEnabled();
  });
});
