export type ToastTone = 'success' | 'error';

export type ToastInput = {
  tone: ToastTone;
  message: string;
  durationMs?: number;
};

const toastSubscribers = new Set<(toast: ToastInput) => void>();

export function showToast(tone: ToastTone, message: string, options: { durationMs?: number } = {}) {
  for (const subscriber of toastSubscribers) {
    subscriber({ tone, message, durationMs: options.durationMs });
  }
}

export function subscribeToast(subscriber: (toast: ToastInput) => void) {
  toastSubscribers.add(subscriber);
  return () => {
    toastSubscribers.delete(subscriber);
  };
}
