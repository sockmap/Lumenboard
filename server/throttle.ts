export interface ThrottleOptions {
  freeAttempts: number
  baseDelayMs: number
  maxDelayMs: number
  forgetAfterMs: number
  maxEntries: number
}

interface Entry {
  failures: number
  lastFailureAt: number
  blockedUntil: number
}

const defaults: ThrottleOptions = {
  freeAttempts: 5,
  baseDelayMs: 30_000,
  maxDelayMs: 15 * 60_000,
  forgetAfterMs: 60 * 60_000,
  maxEntries: 10_000,
}

export class LoginThrottle {
  readonly #options: ThrottleOptions
  readonly #entries = new Map<string, Entry>()

  constructor(options: Partial<ThrottleOptions> = {}) {
    this.#options = { ...defaults, ...options }
  }

  waitMs(keys: string[], now: number): number {
    return Math.max(0, ...keys.map((key) => (this.#entries.get(key)?.blockedUntil ?? 0) - now))
  }

  recordFailure(keys: string[], now: number): void {
    for (const key of keys) this.#penalise(key, now)
  }

  recordSuccess(keys: string[]): void {
    for (const key of keys) this.#entries.delete(key)
  }

  #penalise(key: string, now: number): void {
    const previous = this.#entries.get(key)
    const remembered = previous && now - previous.lastFailureAt < this.#options.forgetAfterMs ? previous.failures : 0
    const failures = remembered + 1
    const over = failures - this.#options.freeAttempts
    const delay = over < 0 ? 0 : Math.min(this.#options.maxDelayMs, this.#options.baseDelayMs * 2 ** Math.min(over, 20))
    this.#entries.delete(key)
    this.#entries.set(key, { failures, lastFailureAt: now, blockedUntil: now + delay })
    if (this.#entries.size > this.#options.maxEntries) {
      const oldest = this.#entries.keys().next().value
      if (oldest !== undefined) this.#entries.delete(oldest)
    }
  }
}
