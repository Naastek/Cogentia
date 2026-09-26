import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { NotificationProvider } from '../overlays/NotificationProvider';
import { acknowledgement, resetAcknowledgementsForTests } from '../overlays/AcknowledgementStore';
import { getNotifications, notification, notify, resetNotificationsForTests } from '../overlays/NotificationStore';
import { useNotification } from '../overlays/useNotification';
import { OperationNotification } from '../overlays/OperationNotification';
import { FeedbackNotice } from '../components/FeedbackNotice';

afterEach(() => {
  vi.useRealTimers();
  act(() => resetNotificationsForTests());
  act(() => resetAcknowledgementsForTests());
});

function NotificationTrigger() {
  const notifications = useNotification();
  return (
    <button
      onClick={() => notifications.notify({ dedupeKey: 'save-product', message: '正在保存商品', tone: 'loading' })}
      type="button"
    >
      保存商品
    </button>
  );
}

describe('unified feedback notifications', () => {
  it('moves legacy state-driven operation feedback into the floating notification store', () => {
    const { rerender } = render(<OperationNotification dedupeKey="legacy-save" message="正在保存" tone="loading" />);

    expect(getNotifications()).toEqual(expect.arrayContaining([
      expect.objectContaining({ dedupeKey: 'legacy-save', message: '正在保存', tone: 'loading' })
    ]));

    rerender(<OperationNotification dedupeKey="legacy-save" message="保存完成" tone="success" />);
    expect(getNotifications().filter((item) => item.dedupeKey === 'legacy-save')).toHaveLength(1);
    expect(getNotifications()).toEqual(expect.arrayContaining([
      expect.objectContaining({ message: '保存完成', tone: 'success' })
    ]));
    expect(screen.queryByText('保存完成')).not.toBeInTheDocument();
  });

  it('anchors the transient notification stack to the top-right viewport edge', () => {
    const styles = readFileSync(`${process.cwd()}/src/design-system/styles.css`, 'utf8');
    const regionRule = styles.match(/\.ds-toast-region\s*\{[^}]+\}/)?.[0] ?? '';
    expect(regionRule).toContain('top: var(--space-5);');
    expect(regionRule).toContain('right: var(--space-5);');
    expect(regionRule).toContain('justify-items: end;');
    expect(regionRule).not.toContain('left: 50%');
  });

  it('lets short notifications hug their content and centers the close glyph', () => {
    const styles = readFileSync(`${process.cwd()}/src/design-system/styles.css`, 'utf8');
    const toastRule = styles.match(/\.ds-toast\s*\{[^}]+\}/)?.[0] ?? '';
    const closeRule = styles.match(/\.ds-toast__close\s*\{[^}]+\}/)?.[0] ?? '';
    const closeIconRule = styles.match(/\.ds-toast__close\s*>\s*svg\s*\{[^}]+\}/)?.[0] ?? '';

    expect(toastRule).toContain('width: fit-content;');
    expect(toastRule).toContain('max-width: 100%;');
    expect(closeRule).toContain('padding: 0;');
    expect(closeIconRule).toContain('display: block;');
  });

  it('keeps acknowledgement feedback centered until the user confirms it', () => {
    vi.useFakeTimers();
    const onAcknowledge = vi.fn();
    render(<NotificationProvider>{null}</NotificationProvider>);

    act(() => {
      acknowledgement.warning('覆盖后旧模板不再用于后续导入。', {
        onAcknowledge,
        title: '模板将被覆盖'
      });
    });

    const dialog = screen.getByRole('alertdialog', { name: '模板将被覆盖' });
    expect(dialog).toHaveTextContent('覆盖后旧模板不再用于后续导入。');
    const descriptionId = dialog.getAttribute('aria-describedby');
    expect(descriptionId).toBeTruthy();
    expect(document.getElementById(descriptionId!)).toHaveTextContent('覆盖后旧模板不再用于后续导入。');
    expect(screen.getByRole('button', { name: '知道了' })).toHaveFocus();
    act(() => vi.advanceTimersByTime(60_000));
    expect(dialog).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '知道了' }));
    expect(onAcknowledge).toHaveBeenCalledWith('confirm');
    expect(dialog).toHaveAttribute('data-state', 'closing');
    act(() => vi.advanceTimersByTime(200));
    expect(screen.queryByRole('alertdialog', { name: '模板将被覆盖' })).not.toBeInTheDocument();
  });

  it('keeps acknowledgement layers above interactive transient notifications', () => {
    const styles = readFileSync(`${process.cwd()}/src/design-system/styles.css`, 'utf8');
    expect(styles).toContain('.ds-overlay-layer--acknowledgement > .ds-overlay-backdrop');
    expect(styles).toContain('z-index: calc(var(--z-toast) + 10 + var(--overlay-stack-offset, 0));');
    expect(styles).toContain('.ds-overlay-layer--acknowledgement > .ds-overlay-surface');
    expect(styles).toContain('z-index: calc(var(--z-toast) + 20 + var(--overlay-stack-offset, 0));');
  });

  it('does not swallow a matching acknowledgement triggered while the previous one closes', () => {
    render(<NotificationProvider>{null}</NotificationProvider>);

    act(() => {
      acknowledgement.info('第一步已完成', {
        dedupeKey: 'same-workflow',
        onAcknowledge: () => acknowledgement.error('后续步骤失败', {
          dedupeKey: 'same-workflow',
          title: '仍需处理'
        }),
        title: '第一步'
      });
    });

    fireEvent.click(screen.getByRole('button', { name: '知道了' }));
    expect(screen.getByRole('alertdialog', { name: '仍需处理' })).toHaveTextContent('后续步骤失败');
  });

  it('queues acknowledgement feedback and displays one centered surface at a time', () => {
    vi.useFakeTimers();
    render(<NotificationProvider>{null}</NotificationProvider>);

    act(() => {
      acknowledgement.info('第一条内容', { title: '第一条' });
      acknowledgement.error('第二条内容', { title: '第二条' });
    });

    expect(screen.getByRole('alertdialog', { name: '第一条' })).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog', { name: '第二条' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭通知' }));
    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByRole('alertdialog', { name: '第二条' })).toBeInTheDocument();
  });

  it('provides an accessible notification API through context and dedupes repeated work', () => {
    render(
      <NotificationProvider>
        <NotificationTrigger />
      </NotificationProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: '保存商品' }));
    fireEvent.click(screen.getByRole('button', { name: '保存商品' }));

    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByText('正在保存商品')).toBeInTheDocument();
  });

  it('keeps loading persistent, then lets its handle update and dismiss the same notification', () => {
    vi.useFakeTimers();
    render(<NotificationProvider>{null}</NotificationProvider>);

    let handle!: ReturnType<typeof notify>;
    act(() => {
      handle = notification.loading('正在导入', { dedupeKey: 'import-file', progress: 25 });
    });

    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.getByText('正在导入')).toBeInTheDocument();

    act(() => {
      handle.update({ message: '导入完成', progress: 100, tone: 'success', durationMs: null });
    });
    expect(screen.getByText('导入完成')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
    expect(getNotifications()).toHaveLength(1);

    act(() => handle.dismiss());
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'closing');
    act(() => vi.advanceTimersByTime(200));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('resets terminal timing and clears loading progress when an operation completes', () => {
    vi.useFakeTimers();
    render(<NotificationProvider>{null}</NotificationProvider>);

    let handle!: ReturnType<typeof notify>;
    act(() => {
      handle = notification.loading('正在同步', { progress: 40 });
      handle.update({ message: '同步完成', tone: 'success' });
    });

    expect(screen.getByText('同步完成')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(getNotifications()[0]).toMatchObject({ durationMs: undefined, progress: undefined, tone: 'success' });

    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'closing');
    act(() => vi.advanceTimersByTime(200));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('pauses automatic closing while a notification is hovered', () => {
    vi.useFakeTimers();
    render(<NotificationProvider>{null}</NotificationProvider>);
    act(() => {
      notification.info('可以继续处理其他任务', { durationMs: 1000 });
    });

    const status = screen.getByRole('status');
    fireEvent.mouseEnter(status);
    act(() => vi.advanceTimersByTime(2000));
    expect(status).toBeInTheDocument();

    fireEvent.mouseLeave(status);
    act(() => vi.advanceTimersByTime(1000));
    expect(status).toHaveAttribute('data-state', 'closing');
  });

  it('uses assertive alert semantics for errors and supports a notification action', () => {
    const onRetry = vi.fn();
    render(<NotificationProvider>{null}</NotificationProvider>);

    act(() => {
      notification.error('无法保存当前修改', { action: { label: '重试', onClick: onRetry }, title: '保存失败' });
    });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('aria-live', 'assertive');
    expect(screen.getByText('保存失败')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps persistent recovery conditions accessible and separate from operation progress', () => {
    expectTypeOf<ComponentProps<typeof FeedbackNotice>['tone']>().toEqualTypeOf<'info' | 'warning' | 'error' | undefined>();
    expectTypeOf<'progress'>().not.toExtend<keyof ComponentProps<typeof FeedbackNotice>>();
    const { rerender } = render(
      <FeedbackNotice action={{ label: '查看详情', onClick: () => undefined }} title="部分渠道未同步" tone="warning">
        2 个渠道需要重新授权。
      </FeedbackNotice>
    );

    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看详情' })).toBeInTheDocument();

    rerender(<FeedbackNotice tone="error">服务暂不可用</FeedbackNotice>);
    expect(screen.getByRole('alert')).toHaveAttribute('aria-live', 'assertive');
  });

  it('queues new notices instead of evicting active loading tasks at the visible cap', () => {
    vi.useFakeTimers();
    render(<NotificationProvider>{null}</NotificationProvider>);

    const loadingHandles: Array<ReturnType<typeof notify>> = [];

    act(() => {
      for (let index = 0; index < 4; index += 1) {
        loadingHandles.push(notification.loading(`任务 ${index + 1}`));
      }
      notification.info('等待展示的通知', { durationMs: null });
    });

    expect(getNotifications().filter((item) => item.open)).toHaveLength(4);
    expect(screen.getByText('任务 1')).toBeInTheDocument();
    expect(screen.queryByText('等待展示的通知')).not.toBeInTheDocument();

    act(() => {
      loadingHandles[0].update({ durationMs: 10, message: '任务 1 已完成', tone: 'success' });
    });
    act(() => vi.advanceTimersByTime(10));
    expect(screen.getByText('任务 1 已完成').closest('[role="status"]')).toHaveAttribute('data-state', 'closing');

    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByText('等待展示的通知')).toBeInTheDocument();
    expect(getNotifications().filter((item) => item.open)).toHaveLength(4);
    expect(getNotifications().filter((item) => item.tone === 'loading' && item.open)).toHaveLength(3);
  });
});
