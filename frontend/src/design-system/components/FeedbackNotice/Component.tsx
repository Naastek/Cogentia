import { AlertCircle, Info, TriangleAlert } from '../../icons';
import { Button } from '../../primitives/Button';
import type { FeedbackNoticeProps } from './types';

function FeedbackIcon({ tone }: { tone: NonNullable<FeedbackNoticeProps['tone']> }) {
  const props = { 'aria-hidden': true, className: 'ds-feedback-notice__icon', size: 18 };
  if (tone === 'error') return <AlertCircle {...props} />;
  if (tone === 'warning') return <TriangleAlert {...props} />;
  return <Info {...props} />;
}

export function FeedbackNotice({ tone = 'info', title, children, action, className }: FeedbackNoticeProps) {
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
      </div>
      {action ? (
        <Button aria-label={action.ariaLabel ?? action.label} className="ds-feedback-notice__action" onClick={action.onClick} variant="secondary">
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}
