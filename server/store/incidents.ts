import type { Incident, IncidentEvent, IncidentEventKind, Severity } from '../../shared/types.ts'
import type { MonitorConfig } from '../../shared/types.ts'
import type { Database, Row } from './database.ts'

const selectIncident = `
  SELECT incidents.*, monitors.config AS monitor_config
  FROM incidents JOIN monitors ON monitors.id = incidents.monitor_id`

function toIncident(row: Row): Incident {
  return {
    id: Number(row['id']),
    monitorId: Number(row['monitor_id']),
    monitorName: (JSON.parse(String(row['monitor_config'])) as MonitorConfig).name,
    severity: String(row['severity']) as Severity,
    cause: String(row['cause']),
    openedAt: Number(row['opened_at']),
    acknowledgedAt: row['acknowledged_at'] as number | null,
    resolvedAt: row['resolved_at'] as number | null,
  }
}

function toEvent(row: Row): IncidentEvent {
  return {
    id: Number(row['id']),
    at: Number(row['at']),
    kind: String(row['kind']) as IncidentEventKind,
    message: String(row['message']),
    isPublic: row['is_public'] === 1,
  }
}

export class IncidentStore {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  list(state: 'open' | 'resolved' | 'all', limit: number): Incident[] {
    const filter = { open: 'WHERE resolved_at IS NULL', resolved: 'WHERE resolved_at IS NOT NULL', all: '' }[state]
    return this.#db.all(`${selectIncident} ${filter} ORDER BY opened_at DESC, incidents.id DESC LIMIT ?`, limit).map(toIncident)
  }

  forMonitor(monitorId: number, limit: number): Incident[] {
    return this.#db
      .all(`${selectIncident} WHERE monitor_id = ? ORDER BY opened_at DESC, incidents.id DESC LIMIT ?`, monitorId, limit)
      .map(toIncident)
  }

  find(id: number): Incident | null {
    const row = this.#db.get(`${selectIncident} WHERE incidents.id = ?`, id)
    return row ? toIncident(row) : null
  }

  openFor(monitorId: number): Incident | null {
    const row = this.#db.get(`${selectIncident} WHERE monitor_id = ? AND resolved_at IS NULL`, monitorId)
    return row ? toIncident(row) : null
  }

  since(monitorIds: number[], from: number, limit: number): Incident[] {
    if (monitorIds.length === 0) return []
    const marks = monitorIds.map(() => '?').join(',')
    return this.#db
      .all(
        `${selectIncident} WHERE monitor_id IN (${marks}) AND (resolved_at IS NULL OR opened_at >= ?)
         ORDER BY opened_at DESC, incidents.id DESC LIMIT ?`,
        ...monitorIds,
        from,
        limit,
      )
      .map(toIncident)
  }

  open(monitorId: number, severity: Severity, cause: string, now: number): number {
    return this.#db.run(
      'INSERT INTO incidents (monitor_id, severity, cause, opened_at) VALUES (?, ?, ?, ?)',
      monitorId,
      severity,
      cause,
      now,
    ).id
  }

  setSeverity(id: number, severity: Severity, cause: string): void {
    this.#db.run('UPDATE incidents SET severity = ?, cause = ? WHERE id = ?', severity, cause, id)
  }

  acknowledge(id: number, now: number): boolean {
    return (
      this.#db.run(
        'UPDATE incidents SET acknowledged_at = ? WHERE id = ? AND acknowledged_at IS NULL AND resolved_at IS NULL',
        now,
        id,
      ).changes > 0
    )
  }

  resolve(id: number, now: number): void {
    this.#db.run('UPDATE incidents SET resolved_at = ? WHERE id = ?', now, id)
  }

  addEvent(incidentId: number, kind: IncidentEventKind, message: string, isPublic: boolean, now: number): void {
    this.#db.run(
      'INSERT INTO incident_events (incident_id, at, kind, message, is_public) VALUES (?, ?, ?, ?, ?)',
      incidentId,
      now,
      kind,
      message,
      isPublic ? 1 : 0,
    )
  }

  events(incidentId: number): IncidentEvent[] {
    return this.#db.all('SELECT * FROM incident_events WHERE incident_id = ? ORDER BY id', incidentId).map(toEvent)
  }
}
