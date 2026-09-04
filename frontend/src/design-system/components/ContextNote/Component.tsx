import type { ContextNoteProps } from './types';
import './ContextNote.css';

/** Always-visible context without notification semantics or decorative warning chrome. */
export function ContextNote({ title, children, tone = 'neutral', className }: ContextNoteProps) {
  return (
    <div className={['ds-context-note', `ds-context-note--${tone}`, className].filter(Boolean).join(' ')} role="note">
      {title ? <strong className="ds-context-note__title">{title}</strong> : null}
      <div className="ds-context-note__message">{children}</div>
    </div>
  );
}
