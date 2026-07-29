import { useEffect, useId, useState } from 'react';
import { Button } from '../../primitives';
import { FocusTrap, overlayManager, Portal, usePresence } from '../../overlays';
import { useOverlayStack } from '../../overlays/useOverlayStack';
import type { PromptDialogProps } from './types';

function validationMessage(value: string, required: boolean, validate?: (value: string) => string | undefined) {
  if (required && !value.trim()) {
    return '此项为必填项。';
  }
  return validate?.(value);
}

export function PromptDialog({
  open,
  title,
  description,
  label,
  value,
  onValueChange,
  onConfirm,
  onCancel,
  confirmText = '确认',
  cancelText = '取消',
  placeholder,
  inputType = 'text',
  required = false,
  validate,
  error,
  risk = 'normal',
  loading = false,
  cancelDisabled = false
}: PromptDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const inputId = useId();
  const errorId = useId();
  const [submitted, setSubmitted] = useState(false);
  const { mounted, state } = usePresence(open);
  const stackStyle = useOverlayStack(mounted);
  const validationError = validationMessage(value, required, validate);
  const displayedError = error ?? (submitted ? validationError : undefined);
  const canCancel = !loading && !cancelDisabled;

  useEffect(() => {
    if (!mounted) {
      return undefined;
    }
    return overlayManager.acquireScrollLock();
  }, [mounted]);

  useEffect(() => {
    if (!open || state === 'closing') {
      setSubmitted(false);
    }
  }, [open, state]);

  if (!mounted || state === null) {
    return null;
  }

  const submit = () => {
    setSubmitted(true);
    if (validationError || error || loading) {
      return;
    }
    onConfirm(value);
  };

  const fieldProps = {
    'aria-describedby': [description ? descriptionId : undefined, displayedError ? errorId : undefined].filter(Boolean).join(' ') || undefined,
    'aria-errormessage': displayedError ? errorId : undefined,
    'aria-invalid': Boolean(displayedError) || undefined,
    className: 'ds-input',
    disabled: loading,
    id: inputId,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onValueChange(event.target.value),
    placeholder,
    required,
    value
  };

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
          className="ds-dialog ds-dialog--prompt"
          data-overlay-surface="prompt-dialog"
          data-state={state}
          onEscapeKeyDown={() => {
            if (canCancel) {
              onCancel();
            }
          }}
          role="dialog"
          style={stackStyle}
        >
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div className="ds-dialog__body">
              <h2 id={titleId}>{title}</h2>
              {description ? <p id={descriptionId}>{description}</p> : null}
              <label className="ds-field" htmlFor={inputId}>
                <span>{label}</span>
                {inputType === 'textarea' ? <textarea {...fieldProps} rows={4} /> : <input {...fieldProps} type="text" />}
              </label>
              {displayedError ? <span className="ds-value ds-value--danger" id={errorId} role="alert">{displayedError}</span> : null}
            </div>
            <footer className="ds-dialog__footer">
              <Button disabled={cancelDisabled || loading} onClick={onCancel}>{cancelText}</Button>
              <Button loading={loading} loadingLabel="处理中" type="submit" variant={risk === 'danger' ? 'danger' : 'primary'}>
                {confirmText}
              </Button>
            </footer>
          </form>
        </FocusTrap>
      </div>
    </Portal>
  );
}
