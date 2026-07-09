export const SESSION_IDLE_LIMIT_MS = 90 * 60 * 1000;
export const SESSION_WATCHDOG_INTERVAL_MS = 30 * 1000;
export const SESSION_KEEPALIVE_AFTER_MS = 10 * 60 * 1000;
export const SESSION_KEEPALIVE_RETRY_AFTER_MS = 5 * 60 * 1000;

const MOUSEMOVE_THROTTLE_MS = 5 * 1000;
const activityEvents = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

interface SessionWatchdogCallbacks {
  getLastApiResponseAt: () => number;
  onIdle: () => void;
  onKeepAlive: () => Promise<void> | void;
}

let callbacks: SessionWatchdogCallbacks | undefined;
let intervalId: number | undefined;
let lastActivityAt = 0;
let lastMousemoveAt = 0;
let lastKeepAliveAttemptAt = 0;
let keepAliveInFlight = false;

function now() {
  return Date.now();
}

function markActivity() {
  lastActivityAt = now();
}

function markMousemoveActivity() {
  const current = now();
  if (current - lastMousemoveAt < MOUSEMOVE_THROTTLE_MS) {
    return;
  }
  lastMousemoveAt = current;
  lastActivityAt = current;
}

function shouldKeepAlive(current: number) {
  if (!callbacks) {
    return false;
  }
  return (
    current - lastActivityAt <= SESSION_KEEPALIVE_AFTER_MS &&
    current - callbacks.getLastApiResponseAt() >= SESSION_KEEPALIVE_AFTER_MS &&
    current - lastKeepAliveAttemptAt >= SESSION_KEEPALIVE_RETRY_AFTER_MS
  );
}

function requestKeepAlive(current: number) {
  if (!callbacks || keepAliveInFlight) {
    return;
  }
  lastKeepAliveAttemptAt = current;
  keepAliveInFlight = true;
  Promise.resolve(callbacks.onKeepAlive()).finally(() => {
    keepAliveInFlight = false;
  });
}

export function checkSessionWatchdog() {
  if (!callbacks) {
    return;
  }

  const current = now();
  if (current - lastActivityAt >= SESSION_IDLE_LIMIT_MS) {
    const onIdle = callbacks.onIdle;
    stopSessionWatchdog();
    onIdle();
    return;
  }

  if (shouldKeepAlive(current)) {
    requestKeepAlive(current);
  }
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible') {
    checkSessionWatchdog();
  }
}

export function updateSessionWatchdogCallbacks(nextCallbacks: SessionWatchdogCallbacks) {
  callbacks = nextCallbacks;
}

export function startSessionWatchdog(nextCallbacks: SessionWatchdogCallbacks) {
  updateSessionWatchdogCallbacks(nextCallbacks);
  if (intervalId) {
    return;
  }

  const current = now();
  lastActivityAt = current;
  lastMousemoveAt = 0;
  lastKeepAliveAttemptAt = 0;

  for (const eventName of activityEvents) {
    window.addEventListener(eventName, markActivity);
  }
  window.addEventListener('mousemove', markMousemoveActivity);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  intervalId = window.setInterval(checkSessionWatchdog, SESSION_WATCHDOG_INTERVAL_MS);
}

export function stopSessionWatchdog() {
  if (!callbacks && !intervalId) {
    return;
  }

  callbacks = undefined;
  keepAliveInFlight = false;
  lastKeepAliveAttemptAt = 0;
  if (intervalId) {
    window.clearInterval(intervalId);
    intervalId = undefined;
  }
  for (const eventName of activityEvents) {
    window.removeEventListener(eventName, markActivity);
  }
  window.removeEventListener('mousemove', markMousemoveActivity);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
}
