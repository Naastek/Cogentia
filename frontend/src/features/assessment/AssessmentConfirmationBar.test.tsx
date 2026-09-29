import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AssessmentDocumentDto } from '../../api/services/assessment';
import { AssessmentConfirmationBar } from './AssessmentConfirmationBar';
import { canPrepareAssessmentExport } from './confirmationPresentation';

function documentWith(confirmation: AssessmentDocumentDto['confirmation']): AssessmentDocumentDto {
  return {
    id: 'DOC-1', employeeId: 'employee-1', employeeName: '员工甲', employeeNo: null, month: '2026-10', department: null, position: null,
    status: 'draft', score: null, qualified: null, updatedAt: '', archiveVersion: null, canExport: false, confirmation,
    hireDate: null, previewHtml: '<main>当前内容</main>', sourceUpdatedAt: null, confirmedPreviewHtml: '<main>已确认内容</main>'
  };
}

describe('AssessmentConfirmationBar', () => {
  it('fails closed when the closed month has no confirmed version and still shows the employee deadline', () => {
    const detail = documentWith({ status: 'expired', deadline: '2026-10-03', version: 'current-v1', confirmedAt: null, confirmedVersion: null, canConfirm: false, canExportConfirmed: false });
    render(<AssessmentConfirmationBar confirming={false} detail={detail} onConfirm={vi.fn()} onPreviewModeChange={vi.fn()} previewMode="current" />);

    expect(screen.getByText('已截止，未确认')).toBeVisible();
    expect(screen.getByText('截止日期').parentElement).toHaveTextContent('2026-10-03');
    expect(screen.getByText('归档').parentElement).toHaveTextContent('未归档');
    expect(screen.queryByRole('button', { name: '确认 2026-10 考核' })).not.toBeInTheDocument();
  });

  it('allows an explicit confirmed snapshot export even if the current document is no longer ready', () => {
    const detail = documentWith({ status: 'changed', deadline: '2026-10-15', version: 'current-v2', confirmedAt: '2026-10-02T09:00:00.000Z', confirmedVersion: 'confirmed-v1', canConfirm: true, canExportConfirmed: true });
    expect(canPrepareAssessmentExport(detail, 'current')).toBe(false);
    expect(canPrepareAssessmentExport(detail, 'confirmed')).toBe(true);
  });
});
