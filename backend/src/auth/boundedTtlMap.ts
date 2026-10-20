/** Bounded store which rejects overflow rather than evicting live security state. */
export class BoundedTtlMap<K, V> {
  private readonly entries = new Map<K, { value: V; expiresAt: number }>();
  constructor(readonly maxEntries: number, readonly ttlMs: number, private readonly now = () => Date.now()) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1 || !(ttlMs > 0)) throw new Error('Invalid TTL map limits');
  }
  prune() {
    const now = this.now();
    for (const [key, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(key);
  }
  get size() { this.prune(); return this.entries.size; }
  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (entry && entry.expiresAt <= this.now()) { this.entries.delete(key); return undefined; }
    return entry?.value;
  }
  has(key: K) { this.get(key); return this.entries.has(key); }
  delete(key: K) { return this.entries.delete(key); }
  set(key: K, value: V, expiresAt = this.now() + this.ttlMs): boolean {
    if (!(expiresAt > this.now())) { this.entries.delete(key); return false; }
    if (!this.entries.has(key) && this.entries.size >= this.maxEntries) {
      this.prune();
      if (this.entries.size >= this.maxEntries) return false;
    }
    this.entries.set(key, { value, expiresAt });
    return true;
  }
}

/** Overflow fails closed: never discard a live revocation to admit another one. */
export class TokenRevocations {
  private readonly tokens: BoundedTtlMap<string, number>;
  private overflowUntil = 0;
  constructor(maxEntries = 50_000, private readonly now = () => Date.now()) {
    this.tokens = new BoundedTtlMap(maxEntries, 1, now);
  }
  revoke(jti: string, expiresAt: number) {
    const expiry = Math.max(expiresAt, this.tokens.get(jti) ?? 0);
    if (expiry > this.now() && !this.tokens.set(jti, expiry, expiry)) {
      this.overflowUntil = Math.max(this.overflowUntil, expiry);
    }
  }
  has(jti: string) { return this.now() < this.overflowUntil || this.tokens.has(jti); }
  prune() { this.tokens.prune(); if (this.now() >= this.overflowUntil) this.overflowUntil = 0; }
  get size() { return this.tokens.size; }
}
