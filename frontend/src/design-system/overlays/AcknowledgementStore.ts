import type { ReactNode } from 'react';
import type { NotificationTone } from './NotificationStore';

export type AcknowledgementTone = Exclude<NotificationTone, 'loading'>;
export type AcknowledgementReason = 'confirm' | 'close';

export type AcknowledgementInput = {
  id?: string;
  dedupeKey?: string;
  tone: AcknowledgementTone;
  title?: string;
  message: ReactNode;
  confirmLabel?: string;
  onAcknowledge?: (reason: AcknowledgementReason) => void;
};

export type AcknowledgementRecord = Required<Pick<AcknowledgementInput, 'id' | 'tone'>> & Omit<AcknowledgementInput, 'id' | 'tone'> & {
  open: boolean;
  createdAt: number;
};

export type AcknowledgementHandle = {
  id: string;
  close: () => void;
  confirm: () => void;
};

type Subscriber = () => void;

let sequence = 0;
let records: AcknowledgementRecord[] = [];
let snapshot: readonly AcknowledgementRecord[] = records;
const subscribers = new Set<Subscriber>();

function publish() {
  snapshot = records;
  for (const subscriber of subscribers) subscriber();
}

function defaultTitle(tone: AcknowledgementTone) {
  if (tone === 'success') return '操作已完成';
  if (tone === 'error') return '操作未完成';
  if (tone === 'warning') return '请确认';
  return '请知悉';
}

function createHandle(id: string): AcknowledgementHandle {
  return {
    id,
    close: () => dismissAcknowledgement(id, 'close'),
    confirm: () => dismissAcknowledgement(id, 'confirm')
  };
}

export function acknowledge(input: AcknowledgementInput): AcknowledgementHandle {
  const existing = records.find((record) =>
    (input.id !== undefined && record.id === input.id)
    || (input.dedupeKey !== undefined && record.dedupeKey === input.dedupeKey)
  );
  if (existing?.open) {
    records = records.map((record) => record.id === existing.id ? {
      ...record,
      ...input,
      id: existing.id,
      open: true,
      title: input.title ?? defaultTitle(input.tone)
    } : record);
    publish();
    return createHandle(existing.id);
  }
  if (existing) {
    records = records.filter((record) => record.id !== existing.id);
  }

  sequence += 1;
  const id = input.id ?? `acknowledgement-${Date.now()}-${sequence}`;
  records = [...records, {
    ...input,
    id,
    open: true,
    title: input.title ?? defaultTitle(input.tone),
    createdAt: Date.now()
  }];
  publish();
  return createHandle(id);
}

export function dismissAcknowledgement(id: string, reason: AcknowledgementReason) {
  const existing = records.find((record) => record.id === id);
  if (!existing || !existing.open) return;
  records = records.map((record) => record.id === id ? { ...record, open: false } : record);
  publish();
  existing.onAcknowledge?.(reason);
}

export function removeAcknowledgement(id: string) {
  const existing = records.find((record) => record.id === id);
  if (!existing || existing.open) return;
  records = records.filter((record) => record.id !== id);
  publish();
}

export function subscribeAcknowledgements(subscriber: Subscriber) {
  subscribers.add(subscriber);
  return () => subscribers.delete(subscriber);
}

export function getAcknowledgements(): readonly AcknowledgementRecord[] {
  return snapshot;
}

export function resetAcknowledgementsForTests() {
  records = [];
  snapshot = records;
  sequence = 0;
  publish();
}

type AcknowledgementOptions = Omit<AcknowledgementInput, 'tone' | 'message'>;

export const acknowledgement = {
  success: (message: ReactNode, input: AcknowledgementOptions = {}) => acknowledge({ ...input, message, tone: 'success' }),
  error: (message: ReactNode, input: AcknowledgementOptions = {}) => acknowledge({ ...input, message, tone: 'error' }),
  warning: (message: ReactNode, input: AcknowledgementOptions = {}) => acknowledge({ ...input, message, tone: 'warning' }),
  info: (message: ReactNode, input: AcknowledgementOptions = {}) => acknowledge({ ...input, message, tone: 'info' })
};
