import { afterEach, describe, expect, it } from 'vitest';
import { getNotifications, resetNotificationsForTests } from '../design-system';
import { appApiErrorMessage, beginAppOperation, notifyApiError } from './feedbackAdapter';

afterEach(() => {
  resetNotificationsForTests();
});

describe('application feedback adapter', () => {
  it('normalizes unknown failures instead of exposing implementation details', () => {
    notifyApiError(new Error('socket hang up'), '保存失败，请稍后重试。');

    expect(getNotifications()[0]).toMatchObject({
      message: '保存失败，请稍后重试。',
      tone: 'error'
    });
  });

  it('normalizes API errors for persistent inline feedback through the app seam', () => {
    expect(appApiErrorMessage(new Error('socket hang up'), '保存失败，请稍后重试。')).toBe('保存失败，请稍后重试。');
  });

  it('creates one persistent operation handle that can become a terminal result', () => {
    const handle = beginAppOperation('正在同步', { dedupeKey: 'sync-products', progress: 20 });
    handle.update({ message: '同步完成', tone: 'success' });

    expect(getNotifications()).toHaveLength(1);
    expect(getNotifications()[0]).toMatchObject({
      durationMs: undefined,
      message: '同步完成',
      progress: undefined,
      tone: 'success'
    });
  });
});
