import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Button } from '../primitives/Button/Component';
import type { AcknowledgementTone } from './AcknowledgementStore';
import { Modal } from './Modal';

export type AcknowledgementDialogProps = {
  confirmLabel?: string;
  message: ReactNode;
  onClose: () => void;
  onConfirm: () => void;
  open: boolean;
  title: string;
  tone?: AcknowledgementTone;
};

function ToneIcon({ tone }: { tone: AcknowledgementTone }) {
  const props = { 'aria-hidden': true, size: 22 };
  if (tone === 'success') return <CheckCircle2 {...props} />;
  if (tone === 'error') return <AlertCircle {...props} />;
  if (tone === 'warning') return <TriangleAlert {...props} />;
  return <Info {...props} />;
}

export function AcknowledgementDialog({
  confirmLabel = '知道了',
  message,
  onClose,
  onConfirm,
  open,
  title,
  tone = 'info'
}: AcknowledgementDialogProps) {
  const messageId = useId();
  return (
    <Modal ariaDescribedBy={messageId} layer="acknowledgement" onOpenChange={(nextOpen) => !nextOpen && onClose()} open={open} role="alertdialog" title={title}>
      <div className={`ds-acknowledgement ds-acknowledgement--${tone}`}>
        <div className="ds-acknowledgement__header">
          <span className="ds-acknowledgement__icon"><ToneIcon tone={tone} /></span>
          <h2>{title}</h2>
          <button aria-label="关闭通知" className="ds-acknowledgement__close" onClick={onClose} type="button">
            <X aria-hidden size={18} />
          </button>
        </div>
        <div className="ds-acknowledgement__message" id={messageId}>{message}</div>
        <div className="ds-acknowledgement__actions">
          <Button data-autofocus="true" onClick={onConfirm} variant="primary">{confirmLabel}</Button>
        </div>
      </div>
    </Modal>
  );
}
