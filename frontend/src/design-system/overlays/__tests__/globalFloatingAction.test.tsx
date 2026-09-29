import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { GlobalFloatingAction } from '../GlobalFloatingAction';

function rect({ height, left = 0, top, width }: { height: number; left?: number; top: number; width: number }) {
  return new DOMRect(left, top, width, height);
}

describe('GlobalFloatingAction avoidance', () => {
  it('stays at the viewport edge when the main landmark receives navigation focus', async () => {
    render(<><main tabIndex={-1}>页面正文</main><GlobalFloatingAction><button type="button">打开洞察</button></GlobalFloatingAction></>);
    const main = screen.getByRole('main');
    const launcher = await screen.findByRole('button', { name: '打开洞察' });
    const mainRect = vi.spyOn(main, 'getBoundingClientRect').mockReturnValue(rect({ height: 700, top: 60, width: 1200 }));
    const launcherRect = vi.spyOn(launcher, 'getBoundingClientRect').mockReturnValue(rect({ height: 44, left: 1100, top: 700, width: 80 }));
    act(() => main.focus());
    fireEvent(window, new Event('resize'));
    expect(main).toHaveFocus();
    expect(launcher.closest('.ds-global-floating-action')).not.toHaveAttribute('data-floating-action-avoidance-offset');
    expect(launcher).toHaveStyle({ translate: '' });
    mainRect.mockRestore();
    launcherRect.mockRestore();
  });
  it('observes its anchor after a deferred Portal mount in StrictMode', async () => {
    render(
      <StrictMode>
        <div data-floating-action-avoidance data-testid="deferred-footer">固定操作栏</div>
        <GlobalFloatingAction>
          <button type="button">延迟挂载操作</button>
        </GlobalFloatingAction>
      </StrictMode>
    );

    const footer = screen.getByTestId('deferred-footer');
    const launcher = await screen.findByRole('button', { name: '延迟挂载操作' });
    const footerRect = vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(rect({ height: 80, top: 640, width: 390 }));
    const launcherRect = vi.spyOn(launcher, 'getBoundingClientRect').mockReturnValue(rect({ height: 44, left: 320, top: 636, width: 60 }));

    fireEvent(window, new Event('resize'));

    await waitFor(() => expect(launcher).toHaveStyle({ translate: '0 -48px' }));
    footerRect.mockRestore();
    launcherRect.mockRestore();
  });

  it('moves a visible bottom-right launcher above an overlapping protected footer', () => {
    render(
      <>
        <div data-floating-action-avoidance data-testid="sticky-footer">固定操作栏</div>
        <GlobalFloatingAction>
          <button type="button">打开洞察</button>
        </GlobalFloatingAction>
      </>
    );

    const footer = screen.getByTestId('sticky-footer');
    const launcher = screen.getByRole('button', { name: '打开洞察' });
    const footerRect = vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(rect({ height: 80, top: 640, width: 390 }));
    const launcherRect = vi.spyOn(launcher, 'getBoundingClientRect').mockReturnValue(rect({ height: 44, left: 320, top: 636, width: 60 }));

    fireEvent(window, new Event('resize'));

    const root = launcher.closest('.ds-global-floating-action');
    expect(root).toHaveAttribute('data-floating-action-avoidance-offset', '48');
    expect(launcher).toHaveStyle({ translate: '0 -48px' });
    expect(680 - 48 + 8).toBeLessThanOrEqual(640);
    footerRect.mockRestore();
    launcherRect.mockRestore();
  });

  it('recomputes on a narrow viewport while retaining normal keyboard activation', () => {
    const onActivate = vi.fn();
    render(
      <>
        <div data-floating-action-avoidance data-testid="mobile-footer">移动端操作栏</div>
        <GlobalFloatingAction avoidanceGap={12}>
          <button onClick={onActivate} type="button">打开洞察</button>
        </GlobalFloatingAction>
      </>
    );

    const footer = screen.getByTestId('mobile-footer');
    const launcher = screen.getByRole('button', { name: '打开洞察' });
    const footerRect = vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(rect({ height: 56, top: 788, width: 390 }));
    const launcherRect = vi.spyOn(launcher, 'getBoundingClientRect').mockReturnValue(rect({ height: 44, left: 322, top: 776, width: 60 }));

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    fireEvent(window, new Event('resize'));

    const root = launcher.closest('.ds-global-floating-action');
    expect(root).toHaveAttribute('data-floating-action-avoidance-offset', '44');
    act(() => launcher.focus());
    expect(launcher).toHaveFocus();
    fireEvent.keyDown(launcher, { key: 'Enter' });
    fireEvent.click(launcher);
    expect(onActivate).toHaveBeenCalledOnce();
    footerRect.mockRestore();
    launcherRect.mockRestore();
  });

  it('keeps an externally focused control clear, ignores launcher focus, and restores after focus leaves', async () => {
    render(
      <>
        <input aria-label="对账金额" />
        <GlobalFloatingAction>
          <button type="button">打开洞察</button>
        </GlobalFloatingAction>
      </>
    );

    const input = screen.getByRole('textbox', { name: '对账金额' });
    const launcher = screen.getByRole('button', { name: '打开洞察' });
    const root = launcher.closest('.ds-global-floating-action');
    const inputRect = vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(rect({ height: 36, top: 640, width: 390 }));
    const launcherRect = vi.spyOn(launcher, 'getBoundingClientRect').mockReturnValue(rect({ height: 44, left: 320, top: 636, width: 60 }));

    act(() => input.focus());
    await waitFor(() => expect(root).toHaveAttribute('data-floating-action-avoidance-offset', '48'));
    expect(680 - 48 + 8).toBeLessThanOrEqual(640);

    act(() => launcher.focus());
    await waitFor(() => expect(root).not.toHaveAttribute('data-floating-action-avoidance-offset'));
    expect(launcher).toHaveStyle({ translate: '' });

    act(() => input.focus());
    await waitFor(() => expect(root).toHaveAttribute('data-floating-action-avoidance-offset', '48'));
    act(() => input.blur());
    await waitFor(() => expect(root).not.toHaveAttribute('data-floating-action-avoidance-offset'));
    expect(document.activeElement).toBe(document.body);
    inputRect.mockRestore();
    launcherRect.mockRestore();
  });
});
