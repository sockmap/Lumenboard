import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProbeReport } from '../server/checks/index.ts'
import { Scheduler } from '../server/scheduler.ts'
import { monitorConfig, report } from './support/fixtures.ts'
import { waitFor } from './support/servers.ts'

function createScheduler(maxConcurrent = 10) {
  const applied: number[] = []
  const pending: ((value: ProbeReport) => void)[] = []
  const scheduler = new Scheduler({
    probe: () => new Promise((resolve) => pending.push(resolve)),
    apply: (id) => applied.push(id),
    onFault: (error) => assert.fail(String(error)),
    maxConcurrent,
    spreadMs: 0,
  })
  const answer = () => pending.shift()?.(report('ok'))
  return { scheduler, applied, pending, answer }
}

test('a new monitor is checked straight away and then on its interval', async () => {
  const { scheduler, applied, pending, answer } = createScheduler()
  scheduler.set(1, monitorConfig({ intervalSeconds: 0.05 }))
  for (let round = 1; round <= 3; round += 1) {
    await waitFor(() => pending.length === 1)
    answer()
    await waitFor(() => applied.length === round)
  }
  scheduler.stop()
})

test('overlapping requests share one check', async () => {
  const { scheduler, applied, pending, answer } = createScheduler()
  scheduler.set(1, monitorConfig())
  await waitFor(() => pending.length === 1)
  const both = Promise.all([scheduler.checkNow(1), scheduler.checkNow(1)])
  assert.equal(pending.length, 1)
  answer()
  assert.deepEqual(await both, [true, true])
  assert.deepEqual(applied, [1])
  scheduler.stop()
})

test('a result from before an edit or removal is dropped', async () => {
  const { scheduler, applied, pending, answer } = createScheduler()
  scheduler.set(1, monitorConfig())
  await waitFor(() => pending.length === 1)
  scheduler.set(1, monitorConfig({ name: 'Edited' }))
  await waitFor(() => pending.length === 2)
  answer()
  answer()
  await waitFor(() => applied.length > 0)
  assert.deepEqual(applied, [1])
  scheduler.remove(1)
  assert.equal(await scheduler.checkNow(1), false)
  scheduler.stop()
})

test('never more than the allowed number of checks at once', async () => {
  const { scheduler, applied, pending, answer } = createScheduler(2)
  for (let id = 1; id <= 5; id += 1) scheduler.set(id, monitorConfig())
  await waitFor(() => pending.length === 2)
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(pending.length, 2)
  for (let done = 1; done <= 5; done += 1) {
    await waitFor(() => pending.length > 0)
    assert.ok(pending.length <= 2)
    answer()
    await waitFor(() => applied.length === done)
  }
  scheduler.stop()
})

test('a failing apply does not stop the schedule', async () => {
  let calls = 0
  const faults: unknown[] = []
  const scheduler = new Scheduler({
    probe: async () => report('ok'),
    apply: () => {
      calls += 1
      if (calls === 1) throw new Error('disk full')
    },
    onFault: (error) => faults.push(error),
    maxConcurrent: 1,
    spreadMs: 0,
  })
  scheduler.set(1, monitorConfig({ intervalSeconds: 0.02 }))
  await waitFor(() => calls >= 2)
  assert.equal(faults.length, 1)
  scheduler.stop()
})
