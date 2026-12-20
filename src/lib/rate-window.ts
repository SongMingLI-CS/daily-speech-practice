// Bounded fixed windows for a single developer process or explicitly
// configured single-instance installations. Expired subjects are swept
// lazily. Never evict live subjects to make room for new ones.
export class LocalWindows {
  private readonly entries = new Map<string, { count: number; reset: number }>();
  private sweepAt = 0;
  constructor(private readonly capacity = 32768) {}
  get size() {
    return this.entries.size;
  }
  consume(key: string, limit: number, duration: number, now: number) {
    if (now >= this.sweepAt) {
      for (const [subject, window] of this.entries)
        if (window.reset <= now) this.entries.delete(subject);
      this.sweepAt = now + 30000;
    }
    let value = this.entries.get(key);
    if (!value || value.reset <= now) {
      if (!value && this.entries.size >= this.capacity) throw new Error("LIMIT_CAPACITY");
      value = { count: 0, reset: now + duration };
      this.entries.set(key, value);
    }
    value.count = Math.min(limit + 1, value.count + 1);
    return {
      success: value.count <= limit,
      limit,
      remaining: Math.max(0, limit - value.count),
      reset: value.reset,
    };
  }
}
