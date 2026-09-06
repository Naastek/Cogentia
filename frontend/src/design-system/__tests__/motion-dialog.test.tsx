import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PromptDialog } from '../components/PromptDialog';
import { usePresence } from '../overlays/usePresence';
import { useReducedMotion } from '../overlays/useReducedMotion';

afterEach(() => {
  document.documentElement.removeAttribute('data-reduce-motion');
  vi.useRealTimers();
});

describe('motion and dialog primitives', () => {
  it('labels the safe return action explicitly for pending import guards', () => {
    const cancel = vi.fn();
    render(<ConfirmDialog cancelText="继续核对" confirmText="保留并关闭" onCancel={cancel} onConfirm={() => undefined} open title="尚未导入" />);
    fireEvent.click(screen.getByRole('button', { name: '继续核对' }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: '取消' })).not.toBeInTheDocument();
  });
  it('responds to both the account reduced-motion attribute and its removal', async () => {
    function Harness() {
      const reducedMotion = useReducedMotion();
      return <output>{String(reducedMotion)}</output>;
    }

    render(<Harness />);
    expect(screen.getByText('false')).toBeInTheDocument();

    await act(async () => {
      document.documentElement.dataset.reduceMotion = 'true';
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    await waitFor(() => expect(screen.getByText('true')).toBeInTheDocument());

    act(() => {
      document.documentElement.removeAttribute('data-reduce-motion');
    });
    await waitFor(() => expect(screen.getByText('false')).toBeInTheDocument());
  });

  it('unmounts presence immediately when reduced motion is enabled', async () => {
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({
        addEventListener: () => undefined,
        addListener: () => undefined,
        matches: true,
        media: '(prefers-reduced-motion: reduce)',
        removeEventListener: () => undefined,
        removeListener: () => undefined
      })
    });

    function Harness() {
      const [open, setOpen] = useState(true);
      const { mounted, state } = usePresence(open);
      return (
        <div>
          <button onClick={() => setOpen(false)} type="button">close</button>
          {mounted ? <output>{state}</output> : <output>unmounted</output>}
        </div>
      );
    }

    try {
      render(<Harness />);
      expect(screen.getByText('open')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'close' }));
      expect(screen.getByText('unmounted')).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, value: originalMatchMedia });
    }
  });

  it('gives ConfirmDialog the shared portal lifecycle, scroll lock, escape handling, and trigger focus return', () => {
    vi.useFakeTimers();

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)} type="button">open confirm</button>
          <ConfirmDialog onCancel={() => setOpen(false)} onConfirm={() => undefined} open={open} title="Confirm removal" />
        </>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'open confirm' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Confirm removal' });
    expect(dialog).toHaveAttribute('data-state', 'opening');
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(dialog).toHaveAttribute('data-state', 'closing');
    expect(document.body.style.overflow).toBe('hidden');
    expect(trigger).toHaveFocus();

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByRole('dialog', { name: 'Confirm removal' })).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
  });

  it('keeps PromptDialog controlled, validates required input, and submits only valid values', () => {
    const onConfirm = vi.fn();

    function Harness() {
      const [value, setValue] = useState('');
      return (
        <PromptDialog
          label="Reason"
          onCancel={() => undefined}
          onConfirm={onConfirm}
          onValueChange={setValue}
          open
          required
          title="Request a reason"
          value={value}
        />
      );
    }

    render(<Harness />);
    const input = screen.getByLabelText('Reason');
    expect(input).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('此项为必填项。');

    fireEvent.change(input, { target: { value: 'Duplicate supplier' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(onConfirm).toHaveBeenCalledWith('Duplicate supplier');
  });
});
