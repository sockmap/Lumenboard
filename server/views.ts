import type { MonitorDetail, MonitorSummary, PublicIncident, PublicStatus, Range } from '../shared/types.ts'
import type { Stores } from './engine.ts'
import { trailing } from './health.ts'
import { dayMs, stripShapes, uptimeOf, windowStart } from './store/history.ts'
import type { MonitorRecord } from './store/monitors.ts'
import type { SettingsStore } from './store/settings.ts'

const publicHistoryDays = 90
const publicIncidentDays = 14

export function summarise(stores: Stores, monitor: MonitorRecord, range: Range, now: number): MonitorSummary {
  const last = stores.history.latest(monitor.id, 1)[0]
  const open = stores.incidents.openFor(monitor.id)
  return {
    id: monitor.id,
    config: monitor.config,
    status: monitor.status,
    statusSince: monitor.statusSince,
    suspect: open === null && !monitor.paused && trailing(monitor.recent, 'xd') > 0,
    flapping: monitor.flapping,
    lastCheckAt: last?.at ?? null,
    lastLatencyMs: last?.latencyMs ?? null,
    lastMessage: last?.message ?? null,
    certExpiresAt: monitor.certExpiresAt,
    openIncidentId: open?.id ?? null,
    uptime: stores.history.uptimeSince(monitor.id, windowStart(stripShapes[range], now)),
    strip: stores.history.strip(monitor.id, range, now),
    createdAt: monitor.createdAt,
  }
}

export function describeMonitor(stores: Stores, monitor: MonitorRecord, range: Range, now: number): MonitorDetail {
  const days = stores.history.days(monitor.id, publicHistoryDays, now)
  return {
    ...summarise(stores, monitor, range, now),
    days,
    uptimes: stores.history.uptimes(monitor.id, days, now),
    recentChecks: stores.history.latest(monitor.id, 25),
    incidents: stores.incidents.forMonitor(monitor.id, 10),
  }
}

function publicIncidents(stores: Stores, monitorIds: number[], now: number): PublicIncident[] {
  return stores.incidents.since(monitorIds, now - publicIncidentDays * dayMs, 30).map((incident) => ({
    id: incident.id,
    monitorName: incident.monitorName,
    severity: incident.severity,
    openedAt: incident.openedAt,
    resolvedAt: incident.resolvedAt,
    updates: stores.incidents
      .events(incident.id)
      .filter((event) => event.isPublic)
      .map(({ at, kind, message }) => ({ at, kind, message })),
  }))
}

export function publicStatus(stores: Stores, settings: SettingsStore, now: number): PublicStatus | null {
  const page = settings.statusPage()
  if (!page.enabled) return null
  const visible = stores.monitors.list().filter((monitor) => monitor.config.isPublic)
  return {
    title: page.title,
    description: page.description,
    generatedAt: now,
    monitors: visible.map((monitor) => {
      const days = stores.history.days(monitor.id, publicHistoryDays, now)
      const total = days.reduce(
        (sum, day) => ({ ok: sum.ok + day.ok, degraded: sum.degraded + day.degraded, down: sum.down + day.down }),
        { ok: 0, degraded: 0, down: 0 },
      )
      return { name: monitor.config.name, status: monitor.status, uptime: uptimeOf(total), days }
    }),
    incidents: publicIncidents(
      stores,
      visible.map((monitor) => monitor.id),
      now,
    ),
  }
}
