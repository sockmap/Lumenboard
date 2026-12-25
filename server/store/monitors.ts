import type { MonitorConfig, MonitorStatus } from '../../shared/types.ts'
import type { Database, Row } from './database.ts'

export interface MonitorRecord {
  id: number
  config: MonitorConfig
  paused: boolean
  status: MonitorStatus
  statusSince: number
  recent: string
  flapping: boolean
  certExpiresAt: number | null
  createdAt: number
}

export interface MonitorState {
  status: MonitorStatus
  recent: string
  flapping: boolean
  certExpiresAt: number | null
}

function toRecord(row: Row): MonitorRecord {
  return {
    id: Number(row['id']),
    config: JSON.parse(String(row['config'])) as MonitorConfig,
    paused: row['paused'] === 1,
    status: String(row['status']) as MonitorStatus,
    statusSince: Number(row['status_since']),
    recent: String(row['recent']),
    flapping: row['flapping'] === 1,
    certExpiresAt: row['cert_expires_at'] as number | null,
    createdAt: Number(row['created_at']),
  }
}

export class MonitorStore {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  list(): MonitorRecord[] {
    return this.#db.all('SELECT * FROM monitors ORDER BY id').map(toRecord)
  }

  find(id: number): MonitorRecord | null {
    const row = this.#db.get('SELECT * FROM monitors WHERE id = ?', id)
    return row ? toRecord(row) : null
  }

  create(config: MonitorConfig, now: number): number {
    return this.#db.run(
      'INSERT INTO monitors (config, status_since, created_at) VALUES (?, ?, ?)',
      JSON.stringify(config),
      now,
      now,
    ).id
  }

  saveConfig(id: number, config: MonitorConfig): void {
    this.#db.run('UPDATE monitors SET config = ? WHERE id = ?', JSON.stringify(config), id)
  }

  saveState(id: number, state: MonitorState, now: number): void {
    this.#db.run(
      `UPDATE monitors SET
         status_since = CASE WHEN status = ? THEN status_since ELSE ? END,
         status = ?, recent = ?, flapping = ?, cert_expires_at = ?
       WHERE id = ?`,
      state.status,
      now,
      state.status,
      state.recent,
      state.flapping ? 1 : 0,
      state.certExpiresAt,
      id,
    )
  }

  reset(id: number, paused: boolean, now: number): void {
    this.#db.run('UPDATE monitors SET paused = ? WHERE id = ?', paused ? 1 : 0, id)
    const status = paused ? 'paused' : 'pending'
    this.saveState(id, { status, recent: '', flapping: false, certExpiresAt: null }, now)
  }

  remove(id: number): boolean {
    return this.#db.run('DELETE FROM monitors WHERE id = ?', id).changes > 0
  }
}
