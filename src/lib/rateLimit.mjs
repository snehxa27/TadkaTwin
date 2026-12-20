import { RateLimitError } from "./errors.mjs";

// shortcut: in-memory per-instance rate limiter; upgrade to API Gateway usage-plan throttling / WAF in production for distributed limits across Lambda instances.
export function createRateLimiter({ windowMs = 60000, maxRequests = 120 } = {}) {
  const buckets = new Map();

  function check(key) {
    const now = Date.now();
    const cutoff = now - windowMs;
    let timestamps = buckets.get(key);
    if (!timestamps) {
      timestamps = [];
      buckets.set(key, timestamps);
    }

    while (timestamps.length > 0 && timestamps[0] <= cutoff) {
      timestamps.shift();
    }

    if (timestamps.length >= maxRequests) {
      const oldest = timestamps[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      throw new RateLimitError(retryAfterSec);
    }

    timestamps.push(now);

    // Periodic bound to avoid unbounded Map growth on long-lived servers
    if (buckets.size > 5000) {
      for (const [k, list] of buckets.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          buckets.delete(k);
        }
      }
    }

    return {
      remaining: Math.max(0, maxRequests - timestamps.length),
      limit: maxRequests
    };
  }

  function reset() {
    buckets.clear();
  }

  return { check, reset };
}
