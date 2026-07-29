import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationProvider } from '../overlays/NotificationProvider';
import { getNotifications, notification, notify, resetNotificationsForTests } from '../overlays/NotificationStore';
import { useNotification } from '../overlays/useNotification';
import { FeedbackNotice } from '../components/FeedbackNotice';

afterEach(() => {
  vi.useRealTimers();
  act(() => resetNotificationsForTests());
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

  it('uses one accessible inline notice component for all feedback tones', () => {
    const { rerender } = render(
      <FeedbackNotice action={{ label: '查看详情', onClick: () => undefined }} progress={60} title="同步中" tone="warning">
        已同步 3 / 5 个渠道
      </FeedbackNotice>
    );

    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '60');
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
