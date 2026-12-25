import { randomBytes } from 'node:crypto'
import type { MonitorConfig, Range, SessionView, SettingsView } from '../shared/types.ts'
import { sameText, type Accounts } from './auth.ts'
import type { Config } from './config.ts'
import type { Engine, Stores } from './engine.ts'
import { HttpError, PolicyError } from './errors.ts'
import type { EventBus } from './events.ts'
import type { LiveStreams } from './http/live.ts'
import { Router, type Context } from './http/router.ts'
import { stripBrackets, type TargetPolicy } from './policy.ts'
import type { Scheduler } from './scheduler.ts'
import type { MonitorRecord } from './store/monitors.ts'
import type { SettingsStore } from './store/settings.ts'
import type { StoredSession } from './store/accounts.ts'
import type { LoginThrottle } from './throttle.ts'
import {
  FieldReader,
  readCredentials,
  readMonitorConfig,
  readNote,
  readStatusPage,
  readWebhook,
} from './validation.ts'
import { describeMonitor, publicStatus, summarise } from './views.ts'

const minimumPassword = 12
const maxMonitors = 500
const maxWebhooks = 20
const ranges: readonly Range[] = ['1h', '24h', '7d', '30d']

export interface Services {
  config: Config
  stores: Stores
  settings: SettingsStore
  accounts: Accounts
  throttle: LoginThrottle
  policy: TargetPolicy
  engine: Engine
  scheduler: Scheduler
  bus: EventBus
  live: LiveStreams
  setSessionCookie: (context: Context, token: string | null) => void
}

function readRange(url: URL): Range {
  const value = url.searchParams.get('range') ?? '24h'
  const range = ranges.find((option) => option === value)
  if (!range) throw new HttpError(400, `range must be one of ${ranges.join(', ')}`)
  return range
}

function found<T>(value: T | null): T {
  if (value === null) throw new HttpError(404, 'Not found')
  return value
}

async function assertTargetAllowed(policy: TargetPolicy, host: string, field: string): Promise<void> {
  try {
    await policy.resolve(host)
  } catch (error) {
    if (error instanceof PolicyError) {
      throw new HttpError(422, 'Some fields need attention', { fields: { [field]: error.message } })
    }
  }
}

function monitorHost(config: MonitorConfig): string {
  return config.kind === 'http' ? stripBrackets(new URL(config.target).hostname) : config.target
}

function sessionView(services: Services, session: StoredSession | null): SessionView {
  const { accounts, config } = services
  const setupRequired = accounts.setupRequired
  return {
    setupRequired,
    setupCodeRequired: setupRequired && config.setupCode !== null,
    username: session ? accounts.username : null,
    csrfToken: session?.csrfToken ?? null,
  }
}

function assertNotThrottled(throttle: LoginThrottle, keys: string[]): void {
  const wait = throttle.waitMs(keys, Date.now())
  if (wait === 0) return
  const seconds = Math.ceil(wait / 1000)
  throw new HttpError(429, 'Too many failed attempts. Wait before trying again', { retryAfterSeconds: seconds })
}

function beginAttempt(throttle: LoginThrottle, keys: string[]): void {
  assertNotThrottled(throttle, keys)
  throttle.recordFailure(keys, Date.now())
}

function addAccountRoutes(router: Router, services: Services): void {
  const { accounts, throttle, config, setSessionCookie } = services
  const clientKey = (context: Context) => `ip:${context.request.socket.remoteAddress ?? 'unknown'}`

  const signIn = (context: Context) => {
    const { token, session } = accounts.startSession(Date.now())
    setSessionCookie(context, token)
    return { value: sessionView(services, session) }
  }

  router.open('GET', '/api/session', ({ session }) => ({ value: sessionView(services, session) }))

  router.open('POST', '/api/setup', async (context) => {
    if (!accounts.setupRequired) throw new HttpError(409, 'An account already exists')
    const credentials = readCredentials(context.body, minimumPassword)
    if (config.setupCode !== null) {
      const keys = [clientKey(context)]
      beginAttempt(throttle, keys)
      const reader = new FieldReader(context.body)
      if (!sameText(reader.text('setupCode', { max: 64 }), config.setupCode)) {
        reader.fail('setupCode', 'This is not the code shown in the server output')
      }
      reader.finish()
      throttle.recordSuccess(keys)
    }
    await accounts.setup(credentials.username, credentials.password, Date.now())
    return signIn(context)
  })

  router.open('POST', '/api/login', async (context) => {
    const { username, password } = readCredentials(context.body, 1)
    const keys = [clientKey(context), 'account']
    beginAttempt(throttle, keys)
    if (!(await accounts.checkCredentials(username, password))) {
      throw new HttpError(401, 'Username or password is wrong')
    }
    throttle.recordSuccess(keys)
    if (context.session) accounts.endSession(context.session)
    return signIn(context)
  })

  router.member('POST', '/api/logout', (context) => {
    accounts.endSession(context.session)
    setSessionCookie(context, null)
    return { value: sessionView(services, null) }
  })

  router.member('POST', '/api/password', async (context) => {
    const reader = new FieldReader(context.body)
    const current = reader.secret('currentPassword', { min: 1, max: 256 })
    const next = reader.secret('newPassword', { min: minimumPassword, max: 256 })
    reader.finish()
    const keys = [clientKey(context), 'account']
    beginAttempt(throttle, keys)
    if (!(await accounts.checkCredentials(accounts.username ?? '', current))) {
      throw new HttpError(422, 'Some fields need attention', { fields: { currentPassword: 'This is not your current password' } })
    }
    throttle.recordSuccess(keys)
    await accounts.changePassword(next, context.session.tokenHash)
    return { value: { changed: true } }
  })
}

function addMonitorRoutes(router: Router, services: Services): void {
  const { stores, engine, scheduler, policy, bus } = services
  const monitorOf = (id: number): MonitorRecord => found(stores.monitors.find(id))
  const summary = (id: number, range: Range = '24h') => ({
    value: summarise(stores, monitorOf(id), range, Date.now()),
  })

  router.member('GET', '/api/monitors', ({ url }) => {
    const range = readRange(url)
    const now = Date.now()
    return { value: stores.monitors.list().map((monitor) => summarise(stores, monitor, range, now)) }
  })

  router.member('POST', '/api/monitors', async ({ body }) => {
    const config = readMonitorConfig(body)
    await assertTargetAllowed(policy, monitorHost(config), 'target')
    if (stores.monitors.list().length >= maxMonitors) throw new HttpError(409, `At most ${maxMonitors} monitors`)
    const id = stores.monitors.create(config, Date.now())
    scheduler.set(id, config)
    bus.publish('monitors', id)
    return { status: 201, ...summary(id) }
  })

  router.member('GET', '/api/monitors/:id', ({ id, url }) => ({
    value: describeMonitor(stores, monitorOf(id), readRange(url), Date.now()),
  }))

  router.member('GET', '/api/monitors/:id/latency', ({ id, url }) => ({
    value: stores.history.latency(monitorOf(id).id, readRange(url), Date.now()),
  }))

  router.member('PUT', '/api/monitors/:id', async ({ id, body }) => {
    monitorOf(id)
    const config = readMonitorConfig(body)
    await assertTargetAllowed(policy, monitorHost(config), 'target')
    const monitor = monitorOf(id)
    engine.updateConfig(monitor, config, Date.now())
    if (!monitor.paused) scheduler.set(id, config)
    return summary(id)
  })

  router.member('DELETE', '/api/monitors/:id', ({ id }) => {
    monitorOf(id)
    scheduler.remove(id)
    stores.monitors.remove(id)
    bus.publish('monitors', id)
    bus.publish('incidents')
    return { value: { removed: id } }
  })

  router.member('POST', '/api/monitors/:id/check', async ({ id }) => {
    monitorOf(id)
    if (!(await scheduler.checkNow(id))) throw new HttpError(409, 'Resume this monitor before checking it')
    return summary(id)
  })

  router.member('POST', '/api/monitors/:id/pause', ({ id }) => {
    engine.setPaused(monitorOf(id), true, Date.now())
    scheduler.remove(id)
    return summary(id)
  })

  router.member('POST', '/api/monitors/:id/resume', ({ id }) => {
    const monitor = monitorOf(id)
    if (monitor.paused) {
      engine.setPaused(monitor, false, Date.now())
      scheduler.set(id, monitor.config)
    }
    return summary(id)
  })
}

function addIncidentRoutes(router: Router, services: Services): void {
  const { incidents } = services.stores
  const detail = (id: number) => ({ value: { ...found(incidents.find(id)), events: incidents.events(id) } })

  router.member('GET', '/api/incidents', () => ({
    value: [...incidents.list('open', 500), ...incidents.list('resolved', 100)],
  }))

  router.member('GET', '/api/incidents/:id', ({ id }) => detail(id))

  router.member('POST', '/api/incidents/:id/acknowledge', ({ id }) => {
    const now = Date.now()
    found(incidents.find(id))
    if (!incidents.acknowledge(id, now)) throw new HttpError(409, 'This incident is already acknowledged or resolved')
    incidents.addEvent(id, 'acknowledged', 'Acknowledged by the operator', false, now)
    incidents.addEvent(id, 'acknowledged', 'We are looking into it', true, now)
    services.bus.publish('incidents', id)
    return detail(id)
  })

  router.member('POST', '/api/incidents/:id/notes', ({ id, body }) => {
    const note = readNote(body)
    found(incidents.find(id))
    incidents.addEvent(id, 'note', note.message, note.isPublic, Date.now())
    services.bus.publish('incidents', id)
    return { status: 201, ...detail(id) }
  })
}

function addWebhookRoutes(router: Router, services: Services): void {
  const { policy, bus } = services
  const { webhooks } = services.stores

  router.member('GET', '/api/webhooks', () => ({ value: webhooks.list() }))

  router.member('POST', '/api/webhooks', async ({ body }) => {
    const input = readWebhook(body)
    await assertTargetAllowed(policy, stripBrackets(new URL(input.url).hostname), 'url')
    if (webhooks.list().length >= maxWebhooks) throw new HttpError(409, `At most ${maxWebhooks} webhooks`)
    const secret = `lbs_${randomBytes(24).toString('base64url')}`
    const id = webhooks.create(input.name, input.url, secret, Date.now())
    webhooks.update(id, input.name, input.url, input.enabled)
    bus.publish('webhooks', id)
    return { status: 201, value: found(webhooks.find(id)) }
  })

  router.member('PUT', '/api/webhooks/:id', async ({ id, body }) => {
    found(webhooks.find(id))
    const input = readWebhook(body)
    await assertTargetAllowed(policy, stripBrackets(new URL(input.url).hostname), 'url')
    webhooks.update(id, input.name, input.url, input.enabled)
    bus.publish('webhooks', id)
    return { value: found(webhooks.find(id)) }
  })

  router.member('DELETE', '/api/webhooks/:id', ({ id }) => {
    if (!webhooks.remove(id)) throw new HttpError(404, 'Not found')
    bus.publish('webhooks', id)
    return { value: { removed: id } }
  })

  router.member('GET', '/api/webhooks/:id/deliveries', ({ id }) => {
    found(webhooks.find(id))
    return { value: webhooks.deliveries(id, 30) }
  })

  router.member('POST', '/api/webhooks/:id/test', ({ id }) => {
    found(webhooks.find(id))
    const now = Date.now()
    webhooks.enqueue(id, 'ping', JSON.stringify({ event: 'ping', occurredAt: new Date(now).toISOString() }), now)
    bus.publish('webhooks', id)
    return { status: 202, value: webhooks.deliveries(id, 30) }
  })

  router.member('POST', '/api/deliveries/:id/retry', ({ id }) => {
    const webhookId = found(webhooks.requeue(id, Date.now()))
    bus.publish('webhooks', webhookId)
    return { status: 202, value: webhooks.deliveries(webhookId, 30) }
  })
}

function addSettingsRoutes(router: Router, services: Services): void {
  const { settings, config, policy, bus } = services
  const view = (): { value: SettingsView } => ({
    value: {
      statusPage: settings.statusPage(),
      allowedNetworks: [...policy.allowedNetworks],
      retentionDays: config.retentionDays,
    },
  })

  router.member('GET', '/api/settings', view)

  router.member('PUT', '/api/settings', ({ body }) => {
    settings.saveStatusPage(readStatusPage(body))
    bus.publish('settings')
    return view()
  })
}

function addLiveRoutes(router: Router, services: Services): void {
  const { live, accounts, stores, settings } = services

  router.member('GET', '/api/events', ({ response, session }) => {
    live.addMember(response, () => accounts.isActive(session))
    return undefined
  })

  router.open('GET', '/api/status', () => {
    const status = publicStatus(stores, settings, Date.now())
    if (!status) throw new HttpError(404, 'The status page is switched off')
    return { value: status }
  })

  router.open('GET', '/api/status/events', ({ response }) => {
    if (!settings.statusPage().enabled) throw new HttpError(404, 'The status page is switched off')
    live.addVisitor(response)
    return undefined
  })

  router.open('GET', '/healthz', () => ({ value: { ok: true } }))
}

export function createRouter(services: Services): Router {
  const router = new Router()
  addAccountRoutes(router, services)
  addMonitorRoutes(router, services)
  addIncidentRoutes(router, services)
  addWebhookRoutes(router, services)
  addSettingsRoutes(router, services)
  addLiveRoutes(router, services)
  return router
}
