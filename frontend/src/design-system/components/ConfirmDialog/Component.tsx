import { useEffect, useId, useState } from 'react';
import { Button } from '../../primitives';
import { FocusTrap, overlayManager, Portal, usePresence } from '../../overlays';
import { useOverlayStack } from '../../overlays/useOverlayStack';
import type { ConfirmDialogProps } from './types';

export function ConfirmDialog({
  open,
  title,
  description,
  risk = 'normal',
  confirmText = '确认',
  cancelText = '取消',
  requireTyping,
  loading = false,
  cancelDisabled = false,
  onConfirm,
  onCancel
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState('');
  const [focusCancel, setFocusCancel] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  const cancelId = useId();
  const { mounted, state } = usePresence(open);
  const stackStyle = useOverlayStack(mounted);

  useEffect(() => {
    if (!mounted) {
      setTyped('');
      return undefined;
    }

    return overlayManager.acquireScrollLock();
  }, [mounted]);

  useEffect(() => {
    if (state === 'closing' || !open) {
      setTyped('');
      setFocusCancel(false);
      return;
    }
    setFocusCancel(true);
  }, [open, state]);

  useEffect(() => {
    if (!focusCancel) {
      return;
    }
    document.getElementById(cancelId)?.focus();
  }, [cancelId, focusCancel]);

  if (!mounted || state === null) {
    return null;
  }
  const disabled = loading || (requireTyping ? typed !== requireTyping : false);
  const canCancel = !loading && !cancelDisabled;

  return (
    <Portal>
      <div
        className="ds-dialog-backdrop ds-scrollarea"
        data-overlay-backdrop="true"
        data-state={state}
        role="presentation"
        style={stackStyle}
      >
      <FocusTrap
        active={state !== 'closing'}
        aria-describedby={description ? descriptionId : undefined}
        aria-hidden={state === 'closing' ? true : undefined}
        aria-labelledby={titleId}
        aria-modal={state === 'closing' ? undefined : true}
        className="ds-dialog"
        data-overlay-surface="confirm-dialog"
        data-state={state}
        onEscapeKeyDown={() => {
          if (canCancel) {
            onCancel();
          }
        }}
        role="dialog"
        style={stackStyle}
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
          <Button disabled={cancelDisabled || loading} id={cancelId} onClick={onCancel}>{cancelText}</Button>
          <Button disabled={disabled} loading={loading} loadingLabel="处理中" onClick={onConfirm} variant={risk === 'danger' ? 'danger' : 'primary'}>
            {confirmText}
          </Button>
        </footer>
      </FocusTrap>
      </div>
    </Portal>
  );
}
