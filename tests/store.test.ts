import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Database } from '../server/store/database.ts'
import { dayMs, HistoryStore, percentile, uptimeOf, utcDay } from '../server/store/history.ts'
import { MonitorStore } from '../server/store/monitors.ts'
import { monitorConfig, report } from './support/fixtures.ts'

const now = Date.UTC(2026, 5, 15, 12, 10)
const minute = 60_000

function open() {
  const db = new Database(':memory:')
  const monitors = new MonitorStore(db)
  return { db, monitors, history: new HistoryStore(db), id: monitors.create(monitorConfig(), now) }
}

test('uptime counts degraded as available and ignores older checks', () => {
  const { history, id } = open()
  history.record(id, report('down'), now - 2 * dayMs)
  for (const outcome of ['ok', 'ok', 'degraded', 'down'] as const) history.record(id, report(outcome), now - minute)
  assert.equal(history.uptimeSince(id, now - dayMs), 0.75)
  assert.equal(history.uptimeSince(id, now - 3 * dayMs), 0.6)
})

test('uptime without data is unknown, never one hundred percent', () => {
  const { history, id } = open()
  assert.equal(history.uptimeSince(id, 0), null)
  assert.equal(uptimeOf({ ok: 0, degraded: 0, down: 0 }), null)
  assert.deepEqual(history.uptimes(id, history.days(id, 90, now), now), {
    day: null,
    week: null,
    month: null,
    quarter: null,
  })
})

test('strip cells group checks by time, with empty cells kept', () => {
  const { history, id } = open()
  history.record(id, report('ok'), now)
  history.record(id, report('down'), now - 1)
  history.record(id, report('ok'), now - 60 * minute)
  const strip = history.strip(id, '24h', now)
  assert.equal(strip.length, 48)
  assert.deepEqual(strip.at(-1), { start: Date.UTC(2026, 5, 15, 12), ok: 1, degraded: 0, down: 1 })
  assert.equal(strip.at(-3)?.ok, 1)
  assert.equal(strip.reduce((sum, cell) => sum + cell.ok + cell.down, 0), 3)
})

test('strip keeps monitors apart', () => {
  const { history, monitors, id } = open()
  const other = monitors.create(monitorConfig(), now)
  history.record(other, report('down'), now)
  assert.equal(history.strip(id, '1h', now).some((cell) => cell.down > 0), false)
})

test('latency points hold percentiles of successful checks only', () => {
  const { history, id } = open()
  for (let index = 1; index <= 20; index += 1) history.record(id, report('ok', { latencyMs: index * 10 }), now + index)
  history.record(id, report('down', { latencyMs: 9_999 }), now + 30)
  const last = history.latency(id, '24h', now + 100).at(-1)
  assert.deepEqual({ ...last, start: 0 }, { start: 0, p50: 100, p95: 190, checks: 21, failures: 1 })
  assert.equal(history.latency(id, '24h', now + 100)[0]?.p50, null)
})

test('percentile uses the nearest rank', () => {
  assert.equal(percentile([], 0.5), null)
  assert.equal(percentile([7], 0.95), 7)
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2)
})

test('daily totals survive pruning of raw checks', () => {
  const { history, id } = open()
  history.record(id, report('ok'), now - 40 * dayMs)
  history.record(id, report('down'), now - 40 * dayMs)
  history.record(id, report('ok'), now)
  history.prune(now - 35 * dayMs)
  assert.equal(history.latest(id, 10).length, 1)
  const days = history.days(id, 90, now)
  assert.equal(days.length, 90)
  assert.equal(days.at(-1)?.day, utcDay(now))
  assert.deepEqual(days.find((day) => day.day === utcDay(now - 40 * dayMs)), { day: '2026-05-06', ok: 1, degraded: 0, down: 1 })
  assert.equal(history.uptimes(id, days, now).quarter, 2 / 3)
})

test('status_since moves only when the status changes', () => {
  const { monitors, id } = open()
  const state = { status: 'up', recent: 'o', flapping: false, certExpiresAt: null } as const
  monitors.saveState(id, state, 100)
  monitors.saveState(id, state, 200)
  assert.equal(monitors.find(id)?.statusSince, 100)
  monitors.saveState(id, { ...state, status: 'down' }, 300)
  assert.equal(monitors.find(id)?.statusSince, 300)
})

test('a failed transaction leaves nothing behind', () => {
  const { db, monitors } = open()
  assert.throws(() =>
    db.transaction(() => {
      monitors.create(monitorConfig(), now)
      throw new Error('stop')
    }),
  )
  assert.equal(monitors.list().length, 1)
})

test('data survives reopening and removal cascades', () => {
  const folder = mkdtempSync(join(tmpdir(), 'lumenboard-store-'))
  const path = join(folder, 'nested', 'board.db')
  try {
    const first = new Database(path)
    const id = new MonitorStore(first).create(monitorConfig({ name: 'Kept' }), now)
    new HistoryStore(first).record(id, report('ok'), now)
    first.close()
    const second = new Database(path)
    const monitors = new MonitorStore(second)
    assert.equal(monitors.find(id)?.config.name, 'Kept')
    monitors.remove(id)
    assert.equal(second.get('SELECT COUNT(*) AS total FROM checks')?.['total'], 0)
    assert.equal(second.get('SELECT COUNT(*) AS total FROM daily')?.['total'], 0)
    second.close()
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('a database from a newer version is refused', () => {
  const folder = mkdtempSync(join(tmpdir(), 'lumenboard-newer-'))
  const path = join(folder, 'board.db')
  try {
    const db = new Database(path)
    db.run('PRAGMA user_version = 99')
    db.close()
    assert.throws(() => new Database(path), /newer version/)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
