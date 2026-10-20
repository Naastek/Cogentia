import { createHash } from 'node:crypto';
import { BoundedTtlMap } from './boundedTtlMap.js';

export class LoginAttemptLimiter {
  readonly failedLoginAttempts: BoundedTtlMap<string, number>;
  readonly inFlightLoginAttempts: BoundedTtlMap<string, number>;
  private overflowUntil = 0;
  constructor(private readonly maxAttempts = 5, private readonly lockMs = 3 * 60_000, maxEntries = 10_000, private readonly now = () => Date.now(), private readonly maxSourceAttempts = 50) {
    this.failedLoginAttempts = new BoundedTtlMap(maxEntries, lockMs, now);
    // Active work must not expire while its password verification is still pending.
    // It is always released in finally; rejecting capacity prevents unbounded work.
    this.inFlightLoginAttempts = new BoundedTtlMap(maxEntries, Infinity, now);
  }
  reserve(account: string, ip: string): { complete: (failed: boolean) => void } | undefined {
    // Bound key byte size as well as entry count; loginAccount is untrusted request text.
    // A shared NAT can contain multiple accounts; keep the original account limit of 5
    // and independently cap source-wide attempts at 50 per window.
    const keys = [account, ip].map((value, index) => `${index}:${createHash('sha256').update(value).digest('hex')}`);
    if (this.now() < this.overflowUntil || keys.some((key, index) =>
      (this.failedLoginAttempts.get(key) ?? 0) + (this.inFlightLoginAttempts.get(key) ?? 0) >= (index === 0 ? this.maxAttempts : this.maxSourceAttempts))) return undefined;
    const reserved: string[] = [];
    for (const key of keys) {
      if (!this.inFlightLoginAttempts.set(key, (this.inFlightLoginAttempts.get(key) ?? 0) + 1)) {
        for (const previous of reserved) this.release(previous);
        return undefined;
      }
      reserved.push(key);
    }
    let completed = false;
    return { complete: (failed) => {
      if (completed) return;
      completed = true;
      for (const key of keys) {
        if (failed) {
          if (!this.failedLoginAttempts.set(key, (this.failedLoginAttempts.get(key) ?? 0) + 1)) {
            this.overflowUntil = Math.max(this.overflowUntil, this.now() + this.lockMs);
          }
        } else if (key === keys[0]) {
          this.failedLoginAttempts.delete(key);
        }
        // Successful logins must not reset a shared IP's failure history.
        this.release(key);
      }
    } };
  }
  private release(key: string) {
    const remaining = (this.inFlightLoginAttempts.get(key) ?? 1) - 1;
    if (remaining > 0) this.inFlightLoginAttempts.set(key, remaining);
    else this.inFlightLoginAttempts.delete(key);
  }
}
