export const assessmentSyncIntervalMinutes = 5;

/** Feishu assessment polling follows the business calendar in Shanghai time. */
export function isAssessmentSyncDue(now: Date, lastAttemptAt: string | null): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', weekday: 'short',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23'
  }).formatToParts(now);
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  const day = Number(value('day'));
  const hour = Number(value('hour'));
  const minute = Number(value('minute'));
  const workMinute = hour * 60 + minute;
  if (!(day >= 25 || day <= 10) || ['Sat', 'Sun'].includes(value('weekday'))
    || workMinute < 9 * 60 + 30 || workMinute > 18 * 60 || minute % assessmentSyncIntervalMinutes !== 0) return false;
  if (!lastAttemptAt) return true;
  const lastAttempt = Date.parse(lastAttemptAt);
  const slotMs = assessmentSyncIntervalMinutes * 60_000;
  return !Number.isFinite(lastAttempt) || Math.floor(lastAttempt / slotMs) < Math.floor(now.getTime() / slotMs);
}
