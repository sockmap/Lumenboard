import type { CheckRecord, DayCell, LatencyPoint, Outcome, Range, StripCell, UptimeFigures } from '../../shared/types.ts'
import type { ProbeReport } from '../checks/index.ts'
import type { Database, Row } from './database.ts'

const minute = 60_000
const hour = 60 * minute
export const dayMs = 24 * hour

export const stripShapes: Record<Range, { cells: number; width: number }> = {
  '1h': { cells: 30, width: 2 * minute },
  '24h': { cells: 48, width: 30 * minute },
  '7d': { cells: 56, width: 3 * hour },
  '30d': { cells: 60, width: 12 * hour },
}

const latencyShapes: Record<Range, { cells: number; width: number }> = {
  '1h': { cells: 60, width: minute },
  '24h': { cells: 96, width: 15 * minute },
  '7d': { cells: 84, width: 2 * hour },
  '30d': { cells: 90, width: 8 * hour },
}

export function windowStart(shape: { cells: number; width: number }, now: number): number {
  return (Math.floor(now / shape.width) - shape.cells + 1) * shape.width
}

export function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

export function percentile(sorted: number[], fraction: number): number | null {
  if (sorted.length === 0) return null
  const index = Math.max(0, Math.ceil(fraction * sorted.length) - 1)
  return sorted[index] ?? null
}

export function uptimeOf(counts: { ok: number; degraded: number; down: number }): number | null {
  const total = counts.ok + counts.degraded + counts.down
  return total === 0 ? null : (counts.ok + counts.degraded) / total
}

function toCheck(row: Row): CheckRecord {
  return {
    id: Number(row['id']),
    at: Number(row['at']),
    outcome: String(row['outcome']) as Outcome,
    latencyMs: row['latency_ms'] as number | null,
    statusCode: row['status_code'] as number | null,
    message: String(row['message']),
    attempts: Number(row['attempts']),
  }
}

export class HistoryStore {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  record(monitorId: number, report: ProbeReport, at: number): void {
    this.#db.run(
      `INSERT INTO checks (monitor_id, at, outcome, latency_ms, status_code, message, attempts)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      monitorId,
      at,
      report.outcome,
      report.latencyMs,
      report.statusCode,
      report.message,
      report.attempts,
    )
    this.#db.run(
      `INSERT INTO daily (monitor_id, day, ${report.outcome}) VALUES (?, ?, 1)
       ON CONFLICT (monitor_id, day) DO UPDATE SET ${report.outcome} = ${report.outcome} + 1`,
      monitorId,
      utcDay(at),
    )
  }

  latest(monitorId: number, limit: number): CheckRecord[] {
    return this.#db
      .all('SELECT * FROM checks WHERE monitor_id = ? ORDER BY at DESC, id DESC LIMIT ?', monitorId, limit)
      .map(toCheck)
  }

  strip(monitorId: number, range: Range, now: number): StripCell[] {
    const shape = stripShapes[range]
    const from = windowStart(shape, now)
    const cells = Array.from({ length: shape.cells }, (_, index): StripCell => ({
      start: from + index * shape.width,
      ok: 0,
      degraded: 0,
      down: 0,
    }))
    const rows = this.#db.all(
      `SELECT CAST((at - ?) / ? AS INTEGER) AS cell, outcome, COUNT(*) AS total FROM checks
       WHERE monitor_id = ? AND at >= ? GROUP BY cell, outcome`,
      from,
      shape.width,
      monitorId,
      from,
    )
    for (const row of rows) {
      const cell = cells[Number(row['cell'])]
      if (cell) cell[String(row['outcome']) as Outcome] = Number(row['total'])
    }
    return cells
  }

  uptimeSince(monitorId: number, since: number): number | null {
    const counts = { ok: 0, degraded: 0, down: 0 }
    const rows = this.#db.all(
      'SELECT outcome, COUNT(*) AS total FROM checks WHERE monitor_id = ? AND at >= ? GROUP BY outcome',
      monitorId,
      since,
    )
    for (const row of rows) counts[String(row['outcome']) as Outcome] = Number(row['total'])
    return uptimeOf(counts)
  }

  days(monitorId: number, count: number, now: number): DayCell[] {
    const rows = this.#db.all(
      'SELECT * FROM daily WHERE monitor_id = ? AND day >= ?',
      monitorId,
      utcDay(now - (count - 1) * dayMs),
    )
    const byDay = new Map(rows.map((row) => [String(row['day']), row]))
    return Array.from({ length: count }, (_, index) => {
      const day = utcDay(now - (count - 1 - index) * dayMs)
      const row = byDay.get(day)
      return {
        day,
        ok: Number(row?.['ok'] ?? 0),
        degraded: Number(row?.['degraded'] ?? 0),
        down: Number(row?.['down'] ?? 0),
      }
    })
  }

  uptimes(monitorId: number, days: DayCell[], now: number): UptimeFigures {
    const quarter = days.reduce(
      (sum, day) => ({ ok: sum.ok + day.ok, degraded: sum.degraded + day.degraded, down: sum.down + day.down }),
      { ok: 0, degraded: 0, down: 0 },
    )
    return {
      day: this.uptimeSince(monitorId, now - dayMs),
      week: this.uptimeSince(monitorId, now - 7 * dayMs),
      month: this.uptimeSince(monitorId, now - 30 * dayMs),
      quarter: uptimeOf(quarter),
    }
  }

  latency(monitorId: number, range: Range, now: number): LatencyPoint[] {
    const shape = latencyShapes[range]
    const from = windowStart(shape, now)
    const samples = Array.from({ length: shape.cells }, () => ({ values: [] as number[], checks: 0, failures: 0 }))
    const rows = this.#db.all(
      'SELECT at, outcome, latency_ms FROM checks WHERE monitor_id = ? AND at >= ?',
      monitorId,
      from,
    )
    for (const row of rows) {
      const sample = samples[Math.floor((Number(row['at']) - from) / shape.width)]
      if (!sample) continue
      sample.checks += 1
      if (row['outcome'] === 'down') sample.failures += 1
      else if (row['latency_ms'] !== null) sample.values.push(Number(row['latency_ms']))
    }
    return samples.map((sample, index) => {
      const sorted = sample.values.sort((left, right) => left - right)
      return {
        start: from + index * shape.width,
        p50: percentile(sorted, 0.5),
        p95: percentile(sorted, 0.95),
        checks: sample.checks,
        failures: sample.failures,
      }
    })
  }

  prune(before: number): void {
    this.#db.run('DELETE FROM checks WHERE at < ?', before)
  }
}
