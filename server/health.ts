import type { Outcome, Severity } from '../shared/types.ts'

export const windowSize = 12
export const flapEnter = 4
export const flapExit = 2

export interface Health {
  recent: string
  flapping: boolean
}

export interface Thresholds {
  failureThreshold: number
  recoveryThreshold: number
}

export type Action =
  | { type: 'open'; severity: Severity; flapping: boolean }
  | { type: 'escalate' }
  | { type: 'ease' }
  | { type: 'flapping' }
  | { type: 'resolve' }

const letters: Record<Outcome, string> = { ok: 'o', degraded: 'd', down: 'x' }

export function trailing(recent: string, accepted: string): number {
  let count = 0
  while (count < recent.length && accepted.includes(recent[recent.length - 1 - count] ?? '')) count += 1
  return count
}

export function countFlips(recent: string): number {
  let flips = 0
  for (let index = 1; index < recent.length; index += 1) {
    if ((recent[index] === 'o') !== (recent[index - 1] === 'o')) flips += 1
  }
  return flips
}

function nextFlapping(wasFlapping: boolean, flips: number): boolean {
  return wasFlapping ? flips > flapExit : flips >= flapEnter
}

function actionsWithoutIncident(recent: string, startedFlapping: boolean, thresholds: Thresholds): Action[] {
  if (trailing(recent, 'x') >= thresholds.failureThreshold) {
    return [{ type: 'open', severity: 'outage', flapping: startedFlapping }]
  }
  if (trailing(recent, 'xd') >= thresholds.failureThreshold || startedFlapping) {
    return [{ type: 'open', severity: 'degraded', flapping: startedFlapping }]
  }
  return []
}

function actionsDuringIncident(
  health: Health,
  startedFlapping: boolean,
  severity: Severity,
  thresholds: Thresholds,
): Action[] {
  const actions: Action[] = startedFlapping ? [{ type: 'flapping' }] : []
  if (severity === 'degraded' && trailing(health.recent, 'x') >= thresholds.failureThreshold) {
    actions.push({ type: 'escalate' })
  }
  if (severity === 'outage' && trailing(health.recent, 'd') >= thresholds.recoveryThreshold) {
    actions.push({ type: 'ease' })
  }
  if (!health.flapping && trailing(health.recent, 'o') >= thresholds.recoveryThreshold) {
    actions.push({ type: 'resolve' })
  }
  return actions
}

export function advance(
  health: Health,
  outcome: Outcome,
  thresholds: Thresholds,
  openSeverity: Severity | null,
): { health: Health; actions: Action[] } {
  const recent = (health.recent + letters[outcome]).slice(-windowSize)
  const next: Health = { recent, flapping: nextFlapping(health.flapping, countFlips(recent)) }
  const startedFlapping = next.flapping && !health.flapping
  const actions = openSeverity
    ? actionsDuringIncident(next, startedFlapping, openSeverity, thresholds)
    : actionsWithoutIncident(recent, startedFlapping, thresholds)
  return { health: next, actions }
}
