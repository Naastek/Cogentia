import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { Drawer } from '../Drawer';
import { Modal } from '../Modal';
import { MOTION_PRESETS } from '../motion';
import { useReducedMotion } from '../useReducedMotion';

describe('overlay primitives', () => {
  const beforeOverlayExitCompletesMs = MOTION_PRESETS.overlay.exit - 1;

  it('uses a faster exit than entrance for shared overlay lifecycle', () => {
    expect(MOTION_PRESETS.overlay).toEqual({ enter: 160, exit: 120 });
  });

  it('uses defined design tokens for overlay styling hooks', () => {
    const styles = readFileSync(`${process.cwd()}/src/design-system/styles.css`, 'utf8');
    const tokens = readFileSync(`${process.cwd()}/src/design-system/tokens/tokens.css`, 'utf8');
    const removedBackdropToken = ['--color-bg', 'strong'].join('-');
    const removedDurationToken = ['--motion-duration', 'moderate'].join('-');

    expect(styles).not.toContain(removedBackdropToken);
    expect(styles).not.toContain(removedDurationToken);
    expect(styles).toContain('background: var(--color-overlay-backdrop);');
    expect(styles).toContain('z-index: calc(var(--z-dialog) + 10 + var(--overlay-stack-offset, 0));');
    expect(styles).toContain('z-index: calc(var(--z-dialog) + 20 + var(--overlay-stack-offset, 0));');
    expect(tokens).toContain('--color-overlay-backdrop:');
  });

  it('supports a workspace-sized modal for dense configuration flows', () => {
    const styles = readFileSync(`${process.cwd()}/src/design-system/styles.css`, 'utf8');
    render(
      <Modal open onOpenChange={() => undefined} size="workspace" title="Import settings">
        configuration content
      </Modal>
    );

    const dialog = screen.getByRole('dialog', { name: 'Import settings' });
    expect(dialog.parentElement).toHaveClass('ds-overlay-layer');
    expect(dialog).toHaveClass('ds-overlay-surface--modal-workspace');
    expect(dialog).not.toHaveClass('ds-overlay-surface--modal-with-description');
    expect(dialog.querySelector('.ds-overlay-surface__workspace-content')).toHaveTextContent('configuration content');
    expect(styles).toContain('width: min(1280px, calc(100vw - var(--space-8)));');
    expect(styles).toContain('height: min(90vh, 960px);');
    expect(styles).toContain('.ds-overlay-surface__workspace-content');
  });

  it('supports a large auto-height modal for multi-field forms without a dense workspace', () => {
    const styles = readFileSync(`${process.cwd()}/src/design-system/styles.css`, 'utf8');
    render(
      <Modal open onOpenChange={() => undefined} size="lg" title="Inventory import">
        import controls
      </Modal>
    );

    const dialog = screen.getByRole('dialog', { name: 'Inventory import' });
    expect(dialog).toHaveClass('ds-overlay-surface--modal-lg');
    expect(dialog).not.toHaveClass('ds-overlay-surface--modal-workspace');
    expect(styles).toContain('width: min(960px, calc(100vw - var(--space-8)));');
  });

  it('keeps modal mounted through opening, open, and closing states before delayed unmount', () => {
    vi.useFakeTimers();

    function Harness() {
      const [open, setOpen] = useState(false);

      return (
        <div>
          <button onClick={() => setOpen(true)} type="button">
            open
          </button>
          <button onClick={() => setOpen(false)} type="button">
            close
          </button>
          <Modal open={open} onOpenChange={setOpen} title="Overlay title">
            overlay content
          </Modal>
        </div>
      );
    }

    render(<Harness />);

    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    const dialog = screen.getByRole('dialog', { name: 'Overlay title' });
    expect(dialog).toHaveAttribute('data-state', 'opening');

    act(() => {
      vi.advanceTimersByTime(MOTION_PRESETS.overlay.enter);
    });
    expect(screen.getByRole('dialog', { name: 'Overlay title' })).toHaveAttribute('data-state', 'open');

    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    expect(screen.getByRole('dialog', { name: 'Overlay title' })).toHaveAttribute('data-state', 'closing');

    act(() => {
      vi.advanceTimersByTime(beforeOverlayExitCompletesMs);
    });
    expect(screen.getByRole('dialog', { name: 'Overlay title' })).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('dialog', { name: 'Overlay title' })).not.toBeInTheDocument();

    vi.useRealTimers();
  });

  it('closes modal on Escape and returns focus to the trigger', () => {
    vi.useFakeTimers();

    function Harness() {
      const [open, setOpen] = useState(false);

      return (
        <div>
          <button onClick={() => setOpen(true)} type="button">
            launch modal
          </button>
          <Modal open={open} onOpenChange={setOpen} title="Escapable modal">
            <button type="button">inside action</button>
          </Modal>
        </div>
      );
    }

    render(<Harness />);

    const trigger = screen.getByRole('button', { name: 'launch modal' });
    trigger.focus();
    fireEvent.click(trigger);

    act(() => {
      vi.advanceTimersByTime(MOTION_PRESETS.overlay.enter);
    });

    const dialog = screen.getByRole('dialog', { name: 'Escapable modal' });
    expect(dialog).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: 'Escape' });

    expect(screen.getByRole('dialog', { name: 'Escapable modal' })).toHaveAttribute('data-state', 'closing');

    act(() => {
      vi.advanceTimersByTime(MOTION_PRESETS.overlay.exit);
    });

    expect(screen.queryByRole('dialog', { name: 'Escapable modal' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    vi.useRealTimers();
  });

  it('closes modal and drawer from backdrop clicks', () => {
    vi.useFakeTimers();
    const onModalChange = vi.fn();
    const onDrawerChange = vi.fn();

    const { rerender } = render(
      <Modal open onOpenChange={onModalChange} title="Backdrop modal">
        modal content
      </Modal>
    );

    fireEvent.click(screen.getByTestId('overlay-backdrop'));
    expect(onModalChange).toHaveBeenCalledWith(false);
    const modalBackdrop = screen.getByTestId('overlay-backdrop');
    const modalDialog = screen.getByRole('dialog', { name: 'Backdrop modal' });
    expect(modalBackdrop).toHaveClass('ds-overlay-backdrop');
    expect(modalBackdrop).toHaveAttribute('data-overlay-backdrop', 'true');
    expect(modalDialog).toHaveClass('ds-overlay-surface', 'ds-overlay-surface--modal');
    expect(modalDialog).toHaveAttribute('data-overlay-surface', 'modal');

    rerender(
      <Drawer open onOpenChange={onDrawerChange} title="Backdrop drawer">
        drawer content
      </Drawer>
    );

    const drawerBackdrop = screen.getByTestId('overlay-backdrop');
    const drawerDialog = screen.getByRole('dialog', { name: 'Backdrop drawer' });
    expect(drawerBackdrop).toHaveClass('ds-overlay-backdrop');
    expect(drawerBackdrop).toHaveAttribute('data-overlay-backdrop', 'true');
    expect(drawerDialog).toHaveClass('ds-overlay-surface', 'ds-overlay-surface--drawer');
    expect(drawerDialog).toHaveAttribute('data-overlay-surface', 'drawer');

    fireEvent.click(drawerBackdrop);
    expect(onDrawerChange).toHaveBeenCalledWith(false);

    vi.useRealTimers();
  });

  it('supports left-side drawers for adaptive navigation', () => {
    render(
      <Drawer open onOpenChange={() => undefined} side="left" title="Primary navigation">
        navigation
      </Drawer>
    );

    expect(screen.getByRole('dialog', { name: 'Primary navigation' })).toHaveAttribute('data-side', 'left');
  });

  it('stacks newer overlay backdrops above lower overlay surfaces', () => {
    render(
      <>
        <Modal open onOpenChange={() => undefined} title="Stacked modal">
          modal content
        </Modal>
        <Drawer open onOpenChange={() => undefined} title="Stacked drawer">
          drawer content
        </Drawer>
      </>
    );

    const backdrops = Array.from(document.querySelectorAll<HTMLElement>('[data-overlay-backdrop="true"]'));
    expect(backdrops).toHaveLength(2);
    expect(backdrops[0].style.getPropertyValue('--overlay-stack-offset')).toBe('0');
    expect(backdrops[1].style.getPropertyValue('--overlay-stack-offset')).toBe('40');
    expect(screen.getByRole('dialog', { name: 'Stacked modal' }).style.getPropertyValue('--overlay-stack-offset')).toBe('0');
    expect(screen.getByRole('dialog', { name: 'Stacked drawer' }).style.getPropertyValue('--overlay-stack-offset')).toBe('40');
  });

  it('locks body scroll while overlays are open and restores it after the last one closes', () => {
    vi.useFakeTimers();

    function Harness() {
      const [modalOpen, setModalOpen] = useState(false);
      const [drawerOpen, setDrawerOpen] = useState(false);

      return (
        <div>
          <button onClick={() => setModalOpen(true)} type="button">
            open modal
          </button>
          <button onClick={() => setDrawerOpen(true)} type="button">
            open drawer
          </button>
          <button onClick={() => setModalOpen(false)} type="button">
            close modal
          </button>
          <button onClick={() => setDrawerOpen(false)} type="button">
            close drawer
          </button>
          <Modal open={modalOpen} onOpenChange={setModalOpen} title="Managed modal">
            modal
          </Modal>
          <Drawer open={drawerOpen} onOpenChange={setDrawerOpen} title="Managed drawer">
            drawer
          </Drawer>
        </div>
      );
    }

    render(<Harness />);
    expect(document.body.style.overflow).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'open modal' }));
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.click(screen.getByRole('button', { name: 'open drawer' }));
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.click(screen.getByRole('button', { name: 'close modal' }));
    expect(document.body.style.overflow).toBe('hidden');
    act(() => {
      vi.advanceTimersByTime(MOTION_PRESETS.overlay.exit);
    });
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.click(screen.getByRole('button', { name: 'close drawer' }));
    expect(document.body.style.overflow).toBe('hidden');
    act(() => {
      vi.advanceTimersByTime(MOTION_PRESETS.drawer.exit);
    });
    expect(document.body.style.overflow).toBe('');

    vi.useRealTimers();
  });

  it('keeps body scroll locked until a closing modal fully unmounts', () => {
    vi.useFakeTimers();

    function Harness() {
      const [open, setOpen] = useState(false);

      return (
        <div>
          <button onClick={() => setOpen(true)} type="button">
            open modal
          </button>
          <button onClick={() => setOpen(false)} type="button">
            close modal
          </button>
          <Modal open={open} onOpenChange={setOpen} title="Closing modal">
            modal
          </Modal>
        </div>
      );
    }

    render(<Harness />);

    fireEvent.click(screen.getByRole('button', { name: 'open modal' }));
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.click(screen.getByRole('button', { name: 'close modal' }));
    expect(screen.getByRole('dialog', { name: 'Closing modal' })).toHaveAttribute('data-state', 'closing');
    expect(document.body.style.overflow).toBe('hidden');

    act(() => {
      vi.advanceTimersByTime(beforeOverlayExitCompletesMs);
    });
    expect(document.body.style.overflow).toBe('hidden');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.body.style.overflow).toBe('');

    vi.useRealTimers();
  });

  it('falls back to no reduced motion when matchMedia is unavailable', () => {
    const originalMatchMedia = window.matchMedia;
    // @ts-expect-error test override
    delete window.matchMedia;
    const states: boolean[] = [];

    function Harness() {
      const reducedMotion = useReducedMotion();

      useEffect(() => {
        states.push(reducedMotion);
      }, [reducedMotion]);

      return <div>{String(reducedMotion)}</div>;
    }

    render(<Harness />);

    expect(screen.getByText('false')).toBeInTheDocument();
    expect(states).toEqual([false]);

    window.matchMedia = originalMatchMedia;
  });
});
