import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { HttpError } from './errors.ts'
import type { AccountStore, StoredSession } from './store/accounts.ts'

const cost = { N: 65_536, r: 8, p: 2 }
const keyLength = 32
const maxHashJobs = 2
const maxQueuedHashJobs = 32
const dayMs = 86_400_000
const idleLimitMs = 7 * dayMs
const absoluteLimitMs = 30 * dayMs
const touchEveryMs = 60_000

let activeHashJobs = 0
const queuedHashJobs: (() => void)[] = []

async function takeHashSlot(): Promise<void> {
  if (activeHashJobs < maxHashJobs) {
    activeHashJobs += 1
    return
  }
  if (queuedHashJobs.length >= maxQueuedHashJobs) {
    throw new HttpError(429, 'Too many sign-in attempts at once', { retryAfterSeconds: 5 })
  }
  await new Promise<void>((resolve) => queuedHashJobs.push(resolve))
}

function releaseHashSlot(): void {
  const next = queuedHashJobs.shift()
  if (next) next()
  else activeHashJobs -= 1
}

async function derive(password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  await takeHashSlot()
  try {
    return await new Promise((resolve, reject) => {
      scrypt(password.normalize('NFKC'), salt, keyLength, { ...options, maxmem: 256 * 1024 * 1024 }, (error, key) => {
        if (error) reject(error)
        else resolve(key)
      })
    })
  } finally {
    releaseHashSlot()
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await derive(password, salt, cost)
  return ['scrypt', cost.N, cost.r, cost.p, salt.toString('base64url'), key.toString('base64url')].join('$')
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, N, r, p, salt, key] = stored.split('$')
  if (scheme !== 'scrypt' || !salt || !key) return false
  const expected = Buffer.from(key, 'base64url')
  const actual = await derive(password, Buffer.from(salt, 'base64url'), { N: Number(N), r: Number(r), p: Number(p) })
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

export function sameText(left: string, right: string): boolean {
  const digest = (text: string) => createHash('sha256').update(text).digest()
  return timingSafeEqual(digest(left), digest(right))
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export class Accounts {
  readonly #store: AccountStore
  #decoyHash: Promise<string> | undefined

  constructor(store: AccountStore) {
    this.#store = store
  }

  get setupRequired(): boolean {
    return this.#store.user() === null
  }

  get username(): string | null {
    return this.#store.user()?.username ?? null
  }

  async setup(username: string, password: string, now: number): Promise<void> {
    if (!this.setupRequired) throw new HttpError(409, 'An account already exists')
    const passwordHash = await hashPassword(password)
    if (!this.#store.createUser(username, passwordHash, now)) throw new HttpError(409, 'An account already exists')
  }

  async checkCredentials(username: string, password: string): Promise<boolean> {
    const user = this.#store.user()
    this.#decoyHash ??= hashPassword(randomBytes(16).toString('hex'))
    const known = user !== null && sameText(user.username.toLowerCase(), username.toLowerCase())
    const matches = await verifyPassword(password, known ? user.passwordHash : await this.#decoyHash)
    return known && matches
  }

  async changePassword(password: string, keepTokenHash: string): Promise<void> {
    this.#store.setPassword(await hashPassword(password))
    this.#store.removeOtherSessions(keepTokenHash)
  }

  startSession(now: number): { token: string; session: StoredSession } {
    const token = randomBytes(32).toString('base64url')
    const session: StoredSession = {
      tokenHash: hashToken(token),
      csrfToken: randomBytes(32).toString('base64url'),
      createdAt: now,
      lastSeenAt: now,
    }
    this.#store.removeExpiredSessions(now - absoluteLimitMs, now - idleLimitMs)
    this.#store.addSession(session)
    return { token, session }
  }

  findSession(token: string, now: number): StoredSession | null {
    const session = this.#store.session(hashToken(token))
    if (!session) return null
    if (now - session.createdAt > absoluteLimitMs || now - session.lastSeenAt > idleLimitMs) {
      this.#store.removeSession(session.tokenHash)
      return null
    }
    if (now - session.lastSeenAt > touchEveryMs) this.#store.touchSession(session.tokenHash, now)
    return session
  }

  isActive(session: StoredSession): boolean {
    return this.#store.session(session.tokenHash) !== null
  }

  endSession(session: StoredSession): void {
    this.#store.removeSession(session.tokenHash)
  }
}
