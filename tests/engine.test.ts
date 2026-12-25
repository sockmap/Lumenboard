import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Engine } from '../server/engine.ts'
import { EventBus } from '../server/events.ts'
import { Database } from '../server/store/database.ts'
import { HistoryStore } from '../server/store/history.ts'
import { IncidentStore } from '../server/store/incidents.ts'
import { MonitorStore } from '../server/store/monitors.ts'
import { WebhookStore } from '../server/store/webhooks.ts'
import type { MonitorConfig, Outcome } from '../shared/types.ts'
import { monitorConfig, report } from './support/fixtures.ts'

function createEngine(overrides: Partial<MonitorConfig> = {}) {
  const db = new Database(':memory:')
  const stores = {
    db,
    monitors: new MonitorStore(db),
    history: new HistoryStore(db),
    incidents: new IncidentStore(db),
    webhooks: new WebhookStore(db),
  }
  const topics: string[] = []
  const bus = new EventBus()
  bus.subscribe((message) => topics.push(message.topic))
  const engine = new Engine(stores, bus)
  const id = stores.monitors.create(monitorConfig(overrides), 0)
  let clock = 0
  const feed = (...outcomes: Outcome[]) => {
    for (const outcome of outcomes) {
      clock += 1000
      engine.applyReport(id, report(outcome), clock)
    }
  }
  const monitor = () => {
    const record = stores.monitors.find(id)
    assert.ok(record)
    return record
  }
  return { ...stores, engine, id, feed, monitor, topics }
}

test('an outage opens, notifies, resolves and keeps its timeline', () => {
  const { feed, incidents, webhooks, monitor, id } = createEngine()
  const hook = webhooks.create('Ops', 'http://127.0.0.1/', 'secret', 0)
  feed('ok')
  assert.equal(monitor().status, 'up')
  feed('down')
  assert.equal(monitor().status, 'up')
  assert.equal(incidents.openFor(id), null)
  feed('down')
  assert.equal(monitor().status, 'down')
  const open = incidents.openFor(id)
  assert.equal(open?.severity, 'outage')
  assert.equal(open?.openedAt, 3000)
  feed('ok', 'ok')
  assert.equal(monitor().status, 'up')
  assert.equal(monitor().statusSince, 5000)
  const closed = incidents.find(open?.id ?? 0)
  assert.equal(closed?.resolvedAt, 5000)
  const events = incidents.events(closed?.id ?? 0)
  assert.deepEqual(events.filter((event) => !event.isPublic).map((event) => event.kind), ['opened', 'resolved'])
  assert.deepEqual(webhooks.deliveries(hook, 10).map((delivery) => delivery.event), ['incident.resolved', 'incident.opened'])
})

test('public timeline entries never carry the technical cause', () => {
  const { feed, incidents, id } = createEngine()
  feed('down', 'down')
  const events = incidents.events(incidents.openFor(id)?.id ?? 0)
  const shared = events.filter((event) => event.isPublic)
  assert.deepEqual(shared.map((event) => event.message), ['Outage detected'])
})

test('escalation notifies once and changes the severity', () => {
  const { feed, incidents, webhooks, id, monitor } = createEngine()
  const hook = webhooks.create('Ops', 'http://127.0.0.1/', 'secret', 0)
  feed('degraded', 'degraded')
  assert.equal(monitor().status, 'degraded')
  feed('down', 'down', 'down')
  assert.equal(incidents.openFor(id)?.severity, 'outage')
  assert.equal(webhooks.deliveries(hook, 10).filter((delivery) => delivery.event === 'incident.escalated').length, 1)
})

test('disabled webhooks receive nothing', () => {
  const { feed, webhooks } = createEngine()
  const hook = webhooks.create('Quiet', 'http://127.0.0.1/', 'secret', 0)
  webhooks.update(hook, 'Quiet', 'http://127.0.0.1/', false)
  feed('down', 'down')
  assert.equal(webhooks.deliveries(hook, 10).length, 0)
})

test('flapping produces one incident with one opening notice', () => {
  const { feed, incidents, webhooks, monitor } = createEngine()
  const hook = webhooks.create('Ops', 'http://127.0.0.1/', 'secret', 0)
  for (let round = 0; round < 12; round += 1) feed('ok', 'down')
  assert.equal(monitor().flapping, true)
  assert.equal(incidents.list('all', 50).length, 1)
  assert.match(incidents.list('all', 1)[0]?.cause ?? '', /^Unstable: \d+ changes/)
  assert.deepEqual(webhooks.deliveries(hook, 50).map((delivery) => delivery.event), ['incident.opened'])
})

test('pausing closes the incident and drops late results', () => {
  const { feed, engine, incidents, monitor, id, history } = createEngine()
  feed('down', 'down')
  engine.setPaused(monitor(), true, 9000)
  assert.equal(monitor().status, 'paused')
  assert.equal(incidents.openFor(id), null)
  feed('down', 'down')
  assert.equal(history.latest(id, 10).length, 2)
  engine.setPaused(monitor(), false, 10_000)
  assert.equal(monitor().status, 'pending')
})

test('changing the target starts health from scratch, renaming does not', () => {
  const { feed, engine, incidents, monitor, id } = createEngine()
  feed('down', 'down')
  engine.updateConfig(monitor(), { ...monitor().config, name: 'Renamed' }, 5000)
  assert.equal(incidents.openFor(id)?.monitorName, 'Renamed')
  engine.updateConfig(monitor(), { ...monitor().config, target: 'http://127.0.0.2/' }, 6000)
  assert.equal(incidents.openFor(id), null)
  assert.equal(monitor().status, 'pending')
  assert.equal(monitor().recent, '')
})

test('results for a removed monitor are ignored', () => {
  const { feed, monitors, id, incidents } = createEngine()
  monitors.remove(id)
  feed('down', 'down')
  assert.equal(incidents.list('all', 5).length, 0)
})

test('changes are announced to listeners', () => {
  const { feed, topics } = createEngine()
  feed('ok')
  assert.deepEqual(topics, ['monitors'])
  feed('down', 'down')
  assert.ok(topics.includes('incidents'))
})
