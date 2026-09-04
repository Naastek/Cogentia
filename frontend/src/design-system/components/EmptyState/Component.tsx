import { Inbox } from 'lucide-react';
import { Button } from '../../primitives';
import type { EmptyStateProps } from './types';

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="ds-state">
      <div className="ds-state__icon">{icon ?? <Inbox aria-hidden />}</div>
      <div className="ds-state__title">{title}</div>
      {description ? <div>{description}</div> : null}
      {action ? (
        <Button onClick={action.onClick} variant="primary">
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}
