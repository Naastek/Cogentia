import { CircleAlert } from 'lucide-react';
import { Button } from '../../primitives';
import { Disclosure } from '../Disclosure';
import type { ErrorStateProps } from './types';

export function ErrorState({ title = '加载失败', description, helpText, errorCode, onRetry, actions }: ErrorStateProps) {
  return (
    <div className="ds-state">
      <CircleAlert aria-hidden className="ds-state__icon" />
      <div className="ds-state__title">{title}</div>
      {description ? <div>{description}</div> : null}
      {helpText ? <div className="ds-value ds-value--muted">{helpText}</div> : null}
      {errorCode ? <Disclosure title="查看错误编号"><code>{errorCode}</code></Disclosure> : null}
      {onRetry ? (
        <Button onClick={onRetry} variant="secondary">
          重试
        </Button>
      ) : null}
      {actions}
    </div>
  );
}
