import { CircleAlert } from 'lucide-react';
import type { ErrorStateProps } from './types';

export function ErrorState({ title = '加载失败', description, errorCode, onRetry }: ErrorStateProps) {
  return (
    <div className="ds-state">
      <CircleAlert aria-hidden className="ds-state__icon" />
      <div className="ds-state__title">{title}</div>
      {description ? <div>{description}</div> : null}
      {errorCode ? <code>{errorCode}</code> : null}
      {onRetry ? (
        <button className="ds-button" onClick={onRetry} type="button">
          重试
        </button>
      ) : null}
    </div>
  );
}
