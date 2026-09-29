import { describe, expect, it } from 'vitest';
import { isAssessmentSyncDue } from './syncSchedule.js';

const shanghai = (value: string) => new Date(`${value}+08:00`);

describe('assessment automatic sync calendar', () => {
  it('runs on five minute slots from the 25th through the next 10th during weekday office hours', () => {
    expect(isAssessmentSyncDue(shanghai('2026-09-25T09:30:00'), null)).toBe(true);
    expect(isAssessmentSyncDue(shanghai('2026-09-30T17:55:00'), null)).toBe(true);
    expect(isAssessmentSyncDue(shanghai('2026-10-01T09:30:00'), null)).toBe(true);
    expect(isAssessmentSyncDue(shanghai('2026-10-09T17:55:00'), null)).toBe(true);
    expect(isAssessmentSyncDue(shanghai('2026-10-09T18:00:00'), null)).toBe(true);
  });

  it('skips dates, weekends, and time outside the requested window', () => {
    for (const value of ['2026-09-24T09:30:00', '2026-10-12T09:30:00', '2026-09-26T09:30:00',
      '2026-09-25T09:25:00', '2026-09-25T18:01:00', '2026-09-25T09:32:00']) {
      expect(isAssessmentSyncDue(shanghai(value), null)).toBe(false);
    }
  });

  it('runs once per five minute slot despite timer and database timestamp drift', () => {
    const now = shanghai('2026-09-25T09:35:00');
    expect(isAssessmentSyncDue(now, shanghai('2026-09-25T09:31:00').toISOString())).toBe(true);
    expect(isAssessmentSyncDue(now, shanghai('2026-09-25T09:30:00').toISOString())).toBe(true);
    expect(isAssessmentSyncDue(now, shanghai('2026-09-25T09:30:00.050').toISOString())).toBe(true);
    expect(isAssessmentSyncDue(shanghai('2026-09-25T09:35:20'), shanghai('2026-09-25T09:35:00.050').toISOString())).toBe(false);
    expect(isAssessmentSyncDue(now, shanghai('2026-09-25T09:40:00').toISOString())).toBe(false);
  });
});
