import { mkdtempSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { App } from '../server/app.ts'
import type { ProbeReport } from '../server/checks/index.ts'
import { loadConfig } from '../server/config.ts'
import { Engine } from '../server/engine.ts'
import { EventBus } from '../server/events.ts'
import { Database } from '../server/store/database.ts'
import { HistoryStore } from '../server/store/history.ts'
import { IncidentStore } from '../server/store/incidents.ts'
import { MonitorStore } from '../server/store/monitors.ts'
import { SettingsStore } from '../server/store/settings.ts'
import { WebhookStore } from '../server/store/webhooks.ts'
import { readMonitorConfig } from '../server/validation.ts'

interface Outage {
  daysAgo: number
  minutes: number
}

interface Service {
  name: string
  latencyMs: number
  isPublic: boolean
  outages: Outage[]
  slowDays: number[]
  isFailing: boolean
}

const minute = 60_000
const day = 24 * 60 * minute

const services: Service[] = [
  { name: 'Storefront', latencyMs: 84, isPublic: true, outages: [{ daysAgo: 9.4, minutes: 26 }], slowDays: [31], isFailing: false },
  { name: 'Checkout API', latencyMs: 132, isPublic: true, outages: [{ daysAgo: 0.45, minutes: 34 }, { daysAgo: 22, minutes: 95 }], slowDays: [19], isFailing: false },
  { name: 'Search', latencyMs: 47, isPublic: true, outages: [{ daysAgo: 0.02, minutes: 60 }], slowDays: [], isFailing: true },
  { name: 'Image resizer', latencyMs: 210, isPublic: true, outages: [], slowDays: [17], isFailing: false },
  { name: 'Mail relay', latencyMs: 61, isPublic: false, outages: [{ daysAgo: 40, minutes: 240 }], slowDays: [], isFailing: false },
  { name: 'Build runner', latencyMs: 18, isPublic: false, outages: [{ daysAgo: 5.2, minutes: 40 }], slowDays: [12], isFailing: false },
]

let seed = 20_261
function random(): number {
  seed = (seed * 48_271) % 2_147_483_647
  return seed / 2_147_483_647
}

function simulate(service: Service, at: number, now: number): ProbeReport {
  const age = (now - at) / day
  const failed = service.outages.some((outage) => age <= outage.daysAgo && age > outage.daysAgo - outage.minutes / 1440)
  const daily = 1 + 0.25 * Math.sin((at / day) * 2 * Math.PI)
  const spike = random() > 0.96 ? 2 + random() * 2 : 1
  const slow = service.slowDays.includes(Math.floor(age)) && random() > 0.7
  const latencyMs = Math.round(service.latencyMs * daily * (0.8 + random() * 0.4) * spike * (slow ? 9 : 1))
  if (failed) return { outcome: 'down', latencyMs: 12, statusCode: 503, message: 'HTTP 503, expected 200-299', certExpiresAt: null, attempts: 2 }
  if (slow) return { outcome: 'degraded', latencyMs, statusCode: 200, message: `Answered in ${latencyMs} ms, limit 800 ms`, certExpiresAt: null, attempts: 1 }
  return { outcome: 'ok', latencyMs, statusCode: 200, message: 'HTTP 200', certExpiresAt: null, attempts: 1 }
}

async function startTarget({ latencyMs, isFailing }: Service): Promise<number> {
  const server = http.createServer((_request, response) => {
    setTimeout(() => response.writeHead(isFailing ? 503 : 200).end(), latencyMs)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

async function fill(file: string): Promise<number> {
  const db = new Database(file)
  const monitors = new MonitorStore(db)
  const stores = {
    db,
    monitors,
    history: new HistoryStore(db),
    incidents: new IncidentStore(db),
    webhooks: new WebhookStore(db),
  }
  const engine = new Engine(stores, new EventBus())
  const now = Date.now()
  let checks = 0
  for (const service of services) {
    const port = await startTarget(service)
    const config = readMonitorConfig({
      name: service.name,
      target: `http://127.0.0.1:${port}/health`,
      isPublic: service.isPublic,
      slowMs: 800,
    })
    const start = now - 60 * day
    const id = monitors.create(config, start)
    for (let at = start; at < now; at += at > now - day ? minute : 10 * minute) {
      engine.applyReport(id, simulate(service, at, now), at)
      checks += 1
    }
  }
  new SettingsStore(db).saveStatusPage({
    title: 'Demo status',
    description: 'Every service and all history on this page is simulated.',
    enabled: true,
  })
  db.close()
  return checks
}

const file = join(mkdtempSync(join(tmpdir(), 'lumenboard-demo-')), 'demo.db')
const checks = await fill(file)
const webRoot = join(import.meta.dirname, '..', 'dist', 'web')
const config = loadConfig({ LUMENBOARD_PORT: '41730', LUMENBOARD_ALLOW_NETWORKS: '127.0.0.0/8', ...process.env, LUMENBOARD_DATA: file }, webRoot)
await new App(config).start()
process.stdout.write(`Demo with ${checks} simulated checks is running at ${config.address}\n`)
