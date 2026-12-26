// @ts-check
const DEFAULT_MAX_REQUESTS = 10;
const DEFAULT_WINDOW_MS = 60 * 1000;

function positiveInteger(name, value) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return value;
}

/** Fixed window per key: at most `maxRequests` every `windowMs`. */
class RateLimiter {
  constructor({ maxRequests = DEFAULT_MAX_REQUESTS, windowMs = DEFAULT_WINDOW_MS } = {}) {
    this.maxRequests = positiveInteger('maxRequests', maxRequests);
    this.windowMs = positiveInteger('windowMs', windowMs);
    /** @type {Map<string, { count: number, resetAt: number }>} */
    this.hits = new Map();
  }

  tryConsume(key) {
    const now = Date.now();
    this.dropExpired(now);
    const entry = this.hits.get(key);
    if (!entry) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }
    if (entry.count >= this.maxRequests) {
      return false;
    }
    entry.count += 1;
    return true;
  }

  /** Milliseconds until `key` can be consumed again; 0 when it already can. */
  retryAfterMs(key) {
    const entry = this.hits.get(key);
    if (!entry || entry.count < this.maxRequests) {
      return 0;
    }
    return Math.max(0, entry.resetAt - Date.now());
  }

  // Every window has the same length and expired entries are removed before a new one is added, so the map is in
  // expiry order: it is enough to look at the front.
  dropExpired(now) {
    for (const [key, entry] of this.hits) {
      if (now < entry.resetAt) {
        return;
      }
      this.hits.delete(key);
    }
  }

  reset() {
    this.hits.clear();
  }
}

module.exports = { RateLimiter, DEFAULT_MAX_REQUESTS, DEFAULT_WINDOW_MS };
