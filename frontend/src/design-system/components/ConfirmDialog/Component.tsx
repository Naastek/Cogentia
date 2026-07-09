import { useEffect, useId, useRef, useState } from 'react';
import { useMotionPresence } from '../useMotionPresence';
import type { ConfirmDialogProps } from './types';

export function ConfirmDialog({
  open,
  title,
  description,
  risk = 'normal',
  confirmText = '确认',
  requireTyping,
  loading = false,
  cancelDisabled = false,
  onConfirm,
  onCancel
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState('');
  const titleId = useId();
  const descriptionId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const surfaceRef = useRef<HTMLElement>(null);
  const { motionState, present } = useMotionPresence(open);

  useEffect(() => {
    if (!open) {
      setTyped('');
      return;
    }
    cancelRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (motionState !== 'closing') {
      return;
    }
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && surfaceRef.current?.contains(activeElement)) {
      activeElement.blur();
    }
  }, [motionState]);

  if (!present) {
    return null;
  }
  const disabled = loading || (requireTyping ? typed !== requireTyping : false);

  return (
    <div className="ds-dialog-backdrop ds-scrollarea" data-state={motionState} role="presentation">
      <section
        aria-describedby={description ? descriptionId : undefined}
        aria-hidden={motionState === 'closing' ? true : undefined}
        aria-labelledby={titleId}
        aria-modal={motionState === 'closing' ? undefined : true}
        className="ds-dialog"
        data-state={motionState}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !loading && !cancelDisabled) {
            event.stopPropagation();
            onCancel();
          }
        }}
        ref={surfaceRef}
        role="dialog"
      >
        <div className="ds-dialog__body">
          <h2 id={titleId}>{title}</h2>
          {description ? <p id={descriptionId}>{description}</p> : null}
          {requireTyping ? (
            <label className="ds-field">
              <span>输入 {requireTyping}</span>
              <input className="ds-input" onChange={(event) => setTyped(event.target.value)} value={typed} />
            </label>
          ) : null}
        </div>
        <footer className="ds-dialog__footer">
          <button className="ds-button" disabled={cancelDisabled} onClick={onCancel} ref={cancelRef} type="button">
            取消
          </button>
          <button className={`ds-button ds-button--${risk === 'danger' ? 'danger' : 'primary'}`} disabled={disabled} onClick={onConfirm} type="button">
            {loading ? '处理中' : confirmText}
          </button>
        </footer>
      </section>
    </div>
  );
}
