import { readFileSync } from 'node:fs';
import { fireEvent, render, screen } from '@testing-library/react';
import { ContextNote, FeedbackNotice } from '@ds';

describe('context and actionable feedback hierarchy', () => {
  it('keeps static scope readable without a notification icon or live announcement', () => {
    const { container } = render(<ContextNote title="数据范围">仅含已导入数据，不代表平台全量。</ContextNote>);
    expect(screen.getByRole('note')).toHaveTextContent('数据范围仅含已导入数据，不代表平台全量。');
    expect(screen.getByRole('note')).not.toHaveAttribute('aria-live');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).not.toBeInTheDocument();
  });

  it('keeps interpretation limits explicit in text without a warning box', () => {
    render(<ContextNote tone="caution" title="不可跨周期汇总">快照可能重叠，仅逐条展示。</ContextNote>);
    expect(screen.getByRole('note')).toHaveClass('ds-context-note--caution');
    expect(screen.getByText('不可跨周期汇总')).toBeVisible();
    const styles = readFileSync('src/design-system/components/ContextNote/ContextNote.css', 'utf8');
    expect(styles).not.toMatch(/(?:^|\s)(?:background|animation|height):|white-space:\s*nowrap/);
    expect(styles).toContain('overflow-wrap: anywhere');
  });

  it('preserves live errors and their recovery action in FeedbackNotice', () => {
    const onRetry = vi.fn();
    render(<FeedbackNotice tone="error" title="文件未导入" action={{ label: '重试', onClick: onRetry }}>请检查文件后重试。</FeedbackNotice>);
    expect(screen.getByRole('alert')).toHaveAttribute('aria-live', 'assertive');
    expect(screen.getByRole('alert').querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('button', { name: '重试' })).toHaveClass('ds-button', 'ds-feedback-notice__action');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledOnce();
    const styles = readFileSync('src/design-system/styles.css', 'utf8');
    const rule = styles.match(/\.ds-feedback-notice\s*\{([^}]+)\}/)?.[1];
    expect(rule).toContain('background: var(--color-surface-card)');
    expect(rule).toContain('border-inline-start: 2px solid var(--feedback-accent)');
  });
});
