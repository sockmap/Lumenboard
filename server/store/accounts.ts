import type { Database } from './database.ts'

export interface User {
  username: string
  passwordHash: string
}

export interface StoredSession {
  tokenHash: string
  csrfToken: string
  createdAt: number
  lastSeenAt: number
}

export class AccountStore {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  user(): User | null {
    const row = this.#db.get('SELECT * FROM users WHERE id = 1')
    return row ? { username: String(row['username']), passwordHash: String(row['password_hash']) } : null
  }

  createUser(username: string, passwordHash: string, now: number): boolean {
    return (
      this.#db.run(
        'INSERT OR IGNORE INTO users (id, username, password_hash, created_at) VALUES (1, ?, ?, ?)',
        username,
        passwordHash,
        now,
      ).changes > 0
    )
  }

  setPassword(passwordHash: string): void {
    this.#db.run('UPDATE users SET password_hash = ? WHERE id = 1', passwordHash)
  }

  reset(): void {
    this.#db.transaction(() => {
      this.#db.run('DELETE FROM users')
      this.#db.run('DELETE FROM sessions')
    })
  }

  addSession(session: StoredSession): void {
    this.#db.run(
      'INSERT INTO sessions (token_hash, csrf_token, created_at, last_seen_at) VALUES (?, ?, ?, ?)',
      session.tokenHash,
      session.csrfToken,
      session.createdAt,
      session.lastSeenAt,
    )
  }

  session(tokenHash: string): StoredSession | null {
    const row = this.#db.get('SELECT * FROM sessions WHERE token_hash = ?', tokenHash)
    if (!row) return null
    return {
      tokenHash,
      csrfToken: String(row['csrf_token']),
      createdAt: Number(row['created_at']),
      lastSeenAt: Number(row['last_seen_at']),
    }
  }

  touchSession(tokenHash: string, now: number): void {
    this.#db.run('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?', now, tokenHash)
  }

  removeSession(tokenHash: string): void {
    this.#db.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash)
  }

  removeOtherSessions(tokenHash: string): void {
    this.#db.run('DELETE FROM sessions WHERE token_hash <> ?', tokenHash)
  }

  removeExpiredSessions(createdBefore: number, seenBefore: number): void {
    this.#db.run('DELETE FROM sessions WHERE created_at < ? OR last_seen_at < ?', createdBefore, seenBefore)
  }
}
