import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advance, countFlips, trailing, type Health } from '../server/health.ts'
import type { Outcome, Severity } from '../shared/types.ts'

const outcomes: Record<string, Outcome> = { o: 'ok', d: 'degraded', x: 'down' }
const thresholds = { failureThreshold: 2, recoveryThreshold: 2 }

function replay(script: string, limits = thresholds): string[] {
  let health: Health = { recent: '', flapping: false }
  let severity: Severity | null = null
  const log: string[] = []
  for (const [index, letter] of [...script].entries()) {
    const step = advance(health, outcomes[letter] ?? 'ok', limits, severity)
    health = step.health
    for (const action of step.actions) {
      log.push(`${index}:${action.type === 'open' ? `open-${action.severity}` : action.type}`)
      if (action.type === 'open') severity = action.severity
      if (action.type === 'escalate') severity = 'outage'
      if (action.type === 'ease') severity = 'degraded'
      if (action.type === 'resolve') severity = null
    }
  }
  return log
}

test('one failure below the threshold opens nothing', () => {
  assert.deepEqual(replay('ooxoo'), [])
})

test('consecutive failures open and consecutive passes resolve', () => {
  assert.deepEqual(replay('oxxxoo'), ['2:open-outage', '5:resolve'])
})

test('one pass during an outage does not resolve it', () => {
  assert.deepEqual(replay('xxox'), ['1:open-outage'])
})

test('a monitor that never worked still opens an incident', () => {
  assert.deepEqual(replay('xx'), ['1:open-outage'])
})

test('degraded results open a degraded incident and escalate on outage', () => {
  assert.deepEqual(replay('oddxxoo'), ['2:open-degraded', '4:escalate', '6:resolve'])
})

test('mixed bad results count together but only claim degraded', () => {
  assert.deepEqual(replay('odx'), ['2:open-degraded'])
})

test('an outage that turns slow eases to degraded', () => {
  assert.deepEqual(replay('xxddoo'), ['1:open-outage', '3:ease', '5:resolve'])
})

test('a flapping service opens one incident and holds it until it settles', () => {
  const log = replay('oxoxooooooooooo')
  assert.deepEqual(log, ['4:open-degraded', '13:resolve'])
})

test('flapping during an incident keeps the same incident open', () => {
  const single = { failureThreshold: 1, recoveryThreshold: 1 }
  const log = replay('oxoxoxoxoxoooooooooooo', single)
  assert.deepEqual(log, ['1:open-outage', '2:resolve', '3:open-outage', '4:flapping', '19:resolve'])
})

test('a threshold of ten fits inside the window', () => {
  const slow = { failureThreshold: 10, recoveryThreshold: 10 }
  assert.deepEqual(replay('x'.repeat(10) + 'o'.repeat(10), slow), ['9:open-outage', '19:resolve'])
})

test('helpers count runs and changes', () => {
  assert.equal(trailing('oxdx', 'xd'), 3)
  assert.equal(trailing('', 'x'), 0)
  assert.equal(countFlips('oxdxo'), 2)
  assert.equal(countFlips('d'), 0)
})
