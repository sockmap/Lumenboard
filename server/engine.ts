import type { Incident, MonitorConfig, MonitorStatus } from '../shared/types.ts'
import type { ProbeReport } from './checks/index.ts'
import type { EventBus } from './events.ts'
import { advance, countFlips, windowSize, type Action, type Health } from './health.ts'
import type { Database } from './store/database.ts'
import type { HistoryStore } from './store/history.ts'
import type { IncidentStore } from './store/incidents.ts'
import type { MonitorRecord, MonitorStore } from './store/monitors.ts'
import type { WebhookStore } from './store/webhooks.ts'

export interface Stores {
  db: Database
  monitors: MonitorStore
  history: HistoryStore
  incidents: IncidentStore
  webhooks: WebhookStore
}

type NotifiedEvent = 'incident.opened' | 'incident.escalated' | 'incident.resolved'

const publicOpening = { degraded: 'Degraded performance detected', outage: 'Outage detected' }

export function buildPayload(event: NotifiedEvent, monitor: MonitorRecord, incident: Incident, now: number): string {
  return JSON.stringify({
    event,
    occurredAt: new Date(now).toISOString(),
    monitor: { id: monitor.id, name: monitor.config.name, kind: monitor.config.kind, target: monitor.config.target },
    incident: {
      id: incident.id,
      severity: incident.severity,
      cause: incident.cause,
      openedAt: new Date(incident.openedAt).toISOString(),
      resolvedAt: incident.resolvedAt === null ? null : new Date(incident.resolvedAt).toISOString(),
    },
  })
}

export class Engine {
  readonly #stores: Stores
  readonly #bus: EventBus

  constructor(stores: Stores, bus: EventBus) {
    this.#stores = stores
    this.#bus = bus
  }

  applyReport(monitorId: number, report: ProbeReport, now: number): void {
    const { db, monitors, history, incidents } = this.#stores
    const incidentsChanged = db.transaction(() => {
      const monitor = monitors.find(monitorId)
      if (!monitor || monitor.paused) return false
      history.record(monitorId, report, now)
      const open = incidents.openFor(monitorId)
      const step = advance(monitor, report.outcome, monitor.config, open?.severity ?? null)
      for (const action of step.actions) this.#perform(action, monitor, step.health, report, now)
      monitors.saveState(
        monitorId,
        {
          ...step.health,
          status: this.#statusAfter(monitorId, monitor.status, report),
          certExpiresAt: report.certExpiresAt ?? monitor.certExpiresAt,
        },
        now,
      )
      return step.actions.length > 0
    })
    this.#bus.publish('monitors', monitorId)
    if (incidentsChanged) this.#announceIncidents()
  }

  updateConfig(monitor: MonitorRecord, config: MonitorConfig, now: number): void {
    const { db, monitors } = this.#stores
    const probeChanged =
      monitor.config.kind !== config.kind ||
      monitor.config.target !== config.target ||
      monitor.config.port !== config.port
    db.transaction(() => {
      if (probeChanged) this.#closeOpenIncident(monitor, 'Closed because the monitor now watches a different target', now)
      monitors.saveConfig(monitor.id, config)
      if (probeChanged) monitors.reset(monitor.id, monitor.paused, now)
    })
    this.#bus.publish('monitors', monitor.id)
    this.#announceIncidents()
  }

  setPaused(monitor: MonitorRecord, paused: boolean, now: number): void {
    if (monitor.paused === paused) return
    this.#stores.db.transaction(() => {
      if (paused) this.#closeOpenIncident(monitor, 'Closed because the monitor was paused', now)
      this.#stores.monitors.reset(monitor.id, paused, now)
    })
    this.#bus.publish('monitors', monitor.id)
    this.#announceIncidents()
  }

  #announceIncidents(): void {
    this.#bus.publish('incidents')
    this.#bus.publish('webhooks')
  }

  #statusAfter(monitorId: number, previous: MonitorStatus, report: ProbeReport): MonitorStatus {
    const open = this.#stores.incidents.openFor(monitorId)
    if (open) return open.severity === 'outage' ? 'down' : 'degraded'
    return report.outcome === 'ok' ? 'up' : previous === 'pending' ? 'pending' : 'up'
  }

  #perform(action: Action, monitor: MonitorRecord, health: Health, report: ProbeReport, now: number): void {
    const { incidents } = this.#stores
    const flapMessage = `Unstable: ${countFlips(health.recent)} changes in the last ${Math.min(health.recent.length, windowSize)} checks`
    if (action.type === 'open') {
      const cause = action.flapping ? flapMessage : report.message
      const id = incidents.open(monitor.id, action.severity, cause, now)
      incidents.addEvent(id, 'opened', cause, false, now)
      incidents.addEvent(id, 'opened', publicOpening[action.severity], true, now)
      this.#notify('incident.opened', monitor, id, now)
      return
    }
    const open = incidents.openFor(monitor.id)
    if (!open) return
    if (action.type === 'escalate') {
      incidents.setSeverity(open.id, 'outage', report.message)
      incidents.addEvent(open.id, 'escalated', report.message, false, now)
      incidents.addEvent(open.id, 'escalated', 'Now a full outage', true, now)
      this.#notify('incident.escalated', monitor, open.id, now)
    } else if (action.type === 'ease') {
      incidents.setSeverity(open.id, 'degraded', report.message)
      incidents.addEvent(open.id, 'eased', report.message, false, now)
      incidents.addEvent(open.id, 'eased', 'Partly recovered, still degraded', true, now)
    } else if (action.type === 'flapping') {
      incidents.addEvent(open.id, 'flapping', `${flapMessage}. Holding this incident open until it settles`, false, now)
    } else {
      this.#resolve(monitor, open, 'Checks are passing again', now)
    }
  }

  #closeOpenIncident(monitor: MonitorRecord, reason: string, now: number): void {
    const open = this.#stores.incidents.openFor(monitor.id)
    if (open) this.#resolve(monitor, open, reason, now)
  }

  #resolve(monitor: MonitorRecord, incident: Incident, reason: string, now: number): void {
    const { incidents } = this.#stores
    incidents.resolve(incident.id, now)
    incidents.addEvent(incident.id, 'resolved', reason, false, now)
    incidents.addEvent(incident.id, 'resolved', 'This incident is resolved', true, now)
    this.#notify('incident.resolved', monitor, incident.id, now)
  }

  #notify(event: NotifiedEvent, monitor: MonitorRecord, incidentId: number, now: number): void {
    const incident = this.#stores.incidents.find(incidentId)
    if (incident) this.#stores.webhooks.enqueueForAll(event, buildPayload(event, monitor, incident, now), now)
  }
}
