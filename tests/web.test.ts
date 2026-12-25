import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { IncidentEvent, LatencyPoint } from '../shared/types.ts'
import { linePath, niceScale, splitRuns, timeTicks } from '../web/src/lib/chart.ts'
import { formatAgo, formatDuration, formatInterval, formatLatency, formatUptime, plural } from '../web/src/lib/format.ts'
import { mergeTimeline } from '../web/src/lib/timeline.ts'
import { layOutTown, type Resident } from '../web/src/lib/town.ts'

test('uptime never rounds up to a perfect score', () => {
  assert.equal(formatUptime(1), '100%')
  assert.equal(formatUptime(0.99999), '99.99%')
  assert.equal(formatUptime(0.9995), '99.95%')
  assert.equal(formatUptime(0.29), '29.00%')
  assert.equal(formatUptime(0), '0.00%')
  assert.equal(formatUptime(null), 'No data')
})

test('latency and durations use readable units', () => {
  assert.deepEqual([null, 0.4, 12.6, 999.4, 1234, 12_345].map(formatLatency), ['–', '<1 ms', '13 ms', '999 ms', '1.23 s', '12.3 s'])
  assert.equal(formatDuration(-5), '0 s')
  assert.equal(formatDuration(59_999), '59 s')
  assert.equal(formatDuration(3_600_000), '1 h')
  assert.equal(formatDuration(5_460_000), '1 h 31 min')
  assert.equal(formatDuration(90_000_000), '1 d 1 h')
  assert.equal(formatAgo(1000, 1200), 'just now')
  assert.equal(formatAgo(0, 61_000), '1 min ago')
})

test('intervals and plurals', () => {
  assert.deepEqual([10, 60, 300, 3600, 7200].map(formatInterval), ['10 seconds', 'minute', '5 minutes', 'hour', '2 hours'])
  assert.equal(plural(1, 'pass', 'passes'), '1 pass')
  assert.equal(plural(0, 'check'), '0 checks')
})

test('scales end on a round value above the data', () => {
  assert.deepEqual(niceScale(66), { max: 80, ticks: [0, 20, 40, 60, 80] })
  assert.deepEqual(niceScale(100).ticks, [0, 25, 50, 75, 100])
  assert.equal(niceScale(0).max, 1)
  for (const value of [0.3, 1, 7, 49, 1234, 98_765]) assert.ok(niceScale(value).max >= value)
})

const point = (p50: number | null): LatencyPoint => ({ start: 0, p50, p95: p50, checks: 1, failures: 0 })

test('gaps in the data split the line instead of bridging it', () => {
  const runs = splitRuns([point(1), point(2), point(null), point(3)], 'p50')
  assert.deepEqual(runs.map((run) => run.map((entry) => entry.index)), [[0, 1], [3]])
  assert.deepEqual(splitRuns([point(null)], 'p50'), [])
  assert.equal(linePath(runs[0] ?? [], (x) => x, (y) => y), 'M0.0 1.0L1.0 2.0')
})

test('time ticks are evenly spaced and end at the latest point', () => {
  assert.deepEqual(timeTicks(60, 7), [9, 19, 29, 39, 49, 59])
  assert.deepEqual(timeTicks(1, 5), [0])
  assert.deepEqual(timeTicks(10, 0), [0, 9])
})

test('public twins fold into the private timeline entry', () => {
  const event = (id: number, kind: IncidentEvent['kind'], message: string, isPublic: boolean): IncidentEvent => ({ id, at: 5, kind, message, isPublic })
  const merged = mergeTimeline([
    event(1, 'opened', 'HTTP 500', false),
    event(2, 'opened', 'Outage detected', true),
    event(3, 'note', 'private', false),
    event(4, 'note', 'public', true),
  ])
  assert.deepEqual(merged.map((entry) => [entry.message, entry.publicMessage]), [['HTTP 500', 'Outage detected'], ['private', null], ['public', null]])
})

test('the town fits its width, keeps its order and never hides trouble', () => {
  const residents = Array.from({ length: 40 }, (_, index): Resident => ({
    id: index + 1,
    name: `Service ${index + 1}`,
    status: index === 39 ? 'down' : 'up',
  }))
  for (const width of [320, 366, 1256]) {
    const houses = layOutTown(residents, width)
    const last = houses.at(-1)
    assert.ok(houses.length > 0 && houses.length < 40)
    assert.ok((houses[0]?.x ?? -1) >= 0 && last && last.x + last.width <= width)
    assert.equal(last.resident.id, 40)
    const ids = houses.map((house) => house.resident.id)
    assert.deepEqual(ids, ids.toSorted((left, right) => left - right))
  }
  assert.deepEqual(layOutTown([], 400), [])
})
