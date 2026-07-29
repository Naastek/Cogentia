import type { ReactNode } from 'react';

export type NotificationTone = 'success' | 'error' | 'warning' | 'info' | 'loading';

export type NotificationAction = {
  label: string;
  onClick: () => void;
  ariaLabel?: string;
};

export type NotificationInput = {
  /** A stable identifier updates an existing notification instead of adding another one. */
  id?: string;
  /** A semantic identifier used to collapse repeated work for the same operation. */
  dedupeKey?: string;
  tone: NotificationTone;
  message: ReactNode;
  title?: ReactNode;
  /** `undefined` uses the tone default; `null` or a non-positive value keeps it visible. */
  durationMs?: number | null;
  action?: NotificationAction;
  /** A value from 0 to 100. Omit it for indeterminate work. */
  progress?: number;
};

export type NotificationRecord = Required<Pick<NotificationInput, 'id' | 'tone'>> & Omit<NotificationInput, 'id' | 'tone'> & {
  open: boolean;
  createdAt: number;
  updatedAt: number;
};

export type NotificationUpdate = Partial<Omit<NotificationInput, 'id' | 'progress'>> & {
  progress?: number | null;
};

export type NotificationHandle = {
  id: string;
  update: (input: NotificationUpdate) => NotificationHandle;
  dismiss: () => void;
};

type NotificationSubscriber = () => void;

const MAX_OPEN_NOTIFICATIONS = 4;
let sequence = 0;
let records: NotificationRecord[] = [];
let pendingRecords: NotificationRecord[] = [];
let snapshot: readonly NotificationRecord[] = records;
const subscribers = new Set<NotificationSubscriber>();

function publish() {
  snapshot = records;
  for (const subscriber of subscribers) {
    subscriber();
  }
}

function createId() {
  sequence += 1;
  return `notification-${Date.now()}-${sequence}`;
}

function createHandle(id: string): NotificationHandle {
  return {
    id,
    update: (input) => {
      updateNotification(id, input);
      return createHandle(id);
    },
    dismiss: () => dismissNotification(id)
  };
}

function isReclaimable(record: NotificationRecord) {
  return record.open
    && record.tone !== 'loading'
    && record.durationMs !== null
    && (record.durationMs === undefined || record.durationMs > 0);
}

function closeOldestCompletedNotification() {
  const oldest = records.find(isReclaimable);
  if (!oldest) {
    return false;
  }
  records = records.map((record) => (record.id === oldest.id ? { ...record, open: false } : record));
  return true;
}

function openCount() {
  return records.filter((record) => record.open).length;
}

function flushPendingNotifications() {
  while (pendingRecords.length > 0 && openCount() < MAX_OPEN_NOTIFICATIONS) {
    const next = pendingRecords.shift();
    if (next) {
      records = [...records, next];
    }
  }
}

function mergeNotification(record: NotificationRecord, input: NotificationUpdate): NotificationRecord {
  const toneChanged = input.tone !== undefined && input.tone !== record.tone;
  const durationMs = toneChanged && input.durationMs === undefined
    ? undefined
    : (input.durationMs !== undefined ? input.durationMs : record.durationMs);
  const progress = input.progress === null || (toneChanged && input.progress === undefined)
    ? undefined
    : (input.progress ?? record.progress);

  return {
    ...record,
    ...input,
    durationMs,
    progress,
    id: record.id,
    open: true,
    updatedAt: Date.now()
  };
}

/** Adds a notification or updates a matching id/dedupeKey. */
export function notify(input: NotificationInput): NotificationHandle {
  const existing = [...records, ...pendingRecords].find(
    (record) =>
      (input.id !== undefined && record.id === input.id) ||
      (input.dedupeKey !== undefined && record.dedupeKey === input.dedupeKey)
  );

  if (existing) {
    records = records.map((record) => (record.id === existing.id ? mergeNotification(record, input) : record));
    pendingRecords = pendingRecords.map((record) => (record.id === existing.id ? mergeNotification(record, input) : record));
    publish();
    return createHandle(existing.id);
  }

  const id = input.id ?? createId();
  const now = Date.now();
  const next: NotificationRecord = {
    ...input,
    id,
    open: true,
    createdAt: now,
    updatedAt: now
  };

  if (openCount() >= MAX_OPEN_NOTIFICATIONS) {
    // Never displace an in-progress task. Reclaim an expiring completed item when
    // possible, then wait for its exit lifecycle before showing the queued item.
    closeOldestCompletedNotification();
    pendingRecords = [...pendingRecords, next];
  } else {
    records = [...records, next];
  }
  publish();
  return createHandle(id);
}

export function updateNotification(id: string, input: NotificationUpdate) {
  const existing = records.find((record) => record.id === id);
  const pending = pendingRecords.find((record) => record.id === id);
  if (!existing && !pending) {
    return;
  }
  records = records.map((record) => (record.id === id ? mergeNotification(record, input) : record));
  pendingRecords = pendingRecords.map((record) => (record.id === id ? mergeNotification(record, input) : record));
  publish();
}

/** Starts the shared exit lifecycle. The provider removes it after the exit motion completes. */
export function dismissNotification(id: string) {
  const existing = records.find((record) => record.id === id);
  if (!existing) {
    const pendingCount = pendingRecords.length;
    pendingRecords = pendingRecords.filter((record) => record.id !== id);
    if (pendingRecords.length !== pendingCount) {
      publish();
    }
    return;
  }
  if (!existing.open) {
    return;
  }
  records = records.map((record) => (record.id === id ? { ...record, open: false } : record));
  publish();
}

export function dismissAllNotifications() {
  if (!records.some((record) => record.open) && pendingRecords.length === 0) {
    return;
  }
  records = records.map((record) => ({ ...record, open: false }));
  pendingRecords = [];
  publish();
}

/** Internal lifecycle hook used by the provider after Presence finishes closing. */
export function removeNotification(id: string) {
  const existing = records.find((record) => record.id === id);
  if (!existing || existing.open) {
    return;
  }
  records = records.filter((record) => record.id !== id);
  flushPendingNotifications();
  publish();
}

export function subscribeNotifications(subscriber: NotificationSubscriber) {
  subscribers.add(subscriber);
  return () => {
    subscribers.delete(subscriber);
  };
}

export function getNotifications(): readonly NotificationRecord[] {
  return snapshot;
}

/** Test-only reset; production code should use dismissAllNotifications instead. */
export function resetNotificationsForTests() {
  records = [];
  pendingRecords = [];
  snapshot = records;
  sequence = 0;
  publish();
}

export const notification = {
  success: (message: ReactNode, input: Omit<NotificationInput, 'tone' | 'message'> = {}) => notify({ ...input, tone: 'success', message }),
  error: (message: ReactNode, input: Omit<NotificationInput, 'tone' | 'message'> = {}) => notify({ ...input, tone: 'error', message }),
  warning: (message: ReactNode, input: Omit<NotificationInput, 'tone' | 'message'> = {}) => notify({ ...input, tone: 'warning', message }),
  info: (message: ReactNode, input: Omit<NotificationInput, 'tone' | 'message'> = {}) => notify({ ...input, tone: 'info', message }),
  loading: (message: ReactNode, input: Omit<NotificationInput, 'tone' | 'message'> = {}) =>
    notify({ ...input, tone: 'loading', durationMs: input.durationMs ?? null, message })
};
