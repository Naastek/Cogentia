import { AlertCircle, CheckCircle2, Info, LoaderCircle, TriangleAlert } from 'lucide-react';
import { Button } from '../../primitives/Button';
import type { FeedbackNoticeProps } from './types';

function FeedbackIcon({ tone }: { tone: NonNullable<FeedbackNoticeProps['tone']> }) {
  const props = { 'aria-hidden': true, className: 'ds-feedback-notice__icon', size: 18 };
  if (tone === 'success') return <CheckCircle2 {...props} />;
  if (tone === 'error') return <AlertCircle {...props} />;
  if (tone === 'warning') return <TriangleAlert {...props} />;
  if (tone === 'loading') return <LoaderCircle {...props} />;
  return <Info {...props} />;
}

export function FeedbackNotice({ tone = 'info', title, children, action, progress, className }: FeedbackNoticeProps) {
  const clampedProgress = progress === undefined ? undefined : Math.max(0, Math.min(100, progress));
  return (
    <div
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
      className={['ds-feedback-notice', `ds-feedback-notice--${tone}`, className].filter(Boolean).join(' ')}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <FeedbackIcon tone={tone} />
      <div className="ds-feedback-notice__content">
        {title ? <div className="ds-feedback-notice__title">{title}</div> : null}
        <div className="ds-feedback-notice__message">{children}</div>
        {clampedProgress !== undefined ? (
          <div
            aria-label={`进度 ${clampedProgress}%`}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={clampedProgress}
            className="ds-feedback-notice__progress"
            role="progressbar"
          >
            <span className="ds-feedback-progress__bar" style={{ width: `${clampedProgress}%` }} />
          </div>
        ) : null}
      </div>
      {action ? (
        <Button aria-label={action.ariaLabel ?? action.label} className="ds-feedback-notice__action" onClick={action.onClick} variant="secondary">
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}
