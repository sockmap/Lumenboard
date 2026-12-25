import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Accounts, sameText } from './auth.ts'
import { probe } from './checks/index.ts'
import type { Config } from './config.ts'
import { Engine, type Stores } from './engine.ts'
import { HttpError } from './errors.ts'
import { EventBus } from './events.ts'
import { LiveStreams } from './http/live.ts'
import { readCookie, readJson, sendError, sendJson } from './http/request.ts'
import type { Context, Router } from './http/router.ts'
import { serveStatic } from './http/static.ts'
import { TargetPolicy, type Resolver } from './policy.ts'
import { createRouter } from './routes.ts'
import { Scheduler } from './scheduler.ts'
import { AccountStore, type StoredSession } from './store/accounts.ts'
import { Database } from './store/database.ts'
import { dayMs, HistoryStore } from './store/history.ts'
import { IncidentStore } from './store/incidents.ts'
import { MonitorStore } from './store/monitors.ts'
import { SettingsStore } from './store/settings.ts'
import { WebhookStore } from './store/webhooks.ts'
import { LoginThrottle } from './throttle.ts'
import { Dispatcher } from './webhooks.ts'

const pruneEveryMs = 60 * 60_000
const safeMethods = new Set(['GET', 'HEAD'])
const sessionSeconds = 30 * 24 * 60 * 60

const securityHeaders = {
  'content-security-policy':
    "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
}

export interface AppOptions {
  resolver?: Resolver
  onFault?: (error: unknown) => void
}

export class App {
  readonly #config: Config
  readonly #stores: Stores
  readonly #accounts: Accounts
  readonly #scheduler: Scheduler
  readonly #dispatcher: Dispatcher
  readonly #live: LiveStreams
  readonly #router: Router
  readonly #server: http.Server
  readonly #hosts: Set<string>
  readonly #cookieName: string
  readonly #onFault: (error: unknown) => void
  #pruneTimer: NodeJS.Timeout | undefined

  constructor(config: Config, options: AppOptions = {}) {
    this.#config = config
    this.#onFault = options.onFault ?? (() => undefined)
    this.#hosts = new Set(config.origins.map((origin) => new URL(origin).host))
    this.#cookieName = config.secureCookies ? '__Host-lumenboard' : 'lumenboard'
    const db = new Database(config.dataFile)
    this.#stores = {
      db,
      monitors: new MonitorStore(db),
      history: new HistoryStore(db),
      incidents: new IncidentStore(db),
      webhooks: new WebhookStore(db),
    }
    const bus = new EventBus()
    const policy = new TargetPolicy(config.allowedNetworks, options.resolver)
    const engine = new Engine(this.#stores, bus)
    this.#accounts = new Accounts(new AccountStore(db))
    this.#live = new LiveStreams(bus)
    this.#scheduler = new Scheduler({
      probe: (monitor) => probe(monitor, policy, config.retryDelayMs),
      apply: (id, report) => engine.applyReport(id, report, Date.now()),
      onFault: this.#onFault,
      maxConcurrent: 24,
      spreadMs: 5_000,
    })
    this.#dispatcher = new Dispatcher({
      store: this.#stores.webhooks,
      policy,
      bus,
      onFault: this.#onFault,
      ...(config.webhookRetryDelaysMs ? { retryDelays: config.webhookRetryDelaysMs } : {}),
    })
    this.#router = createRouter({
      config,
      stores: this.#stores,
      settings: new SettingsStore(db),
      accounts: this.#accounts,
      throttle: new LoginThrottle(),
      policy,
      engine,
      scheduler: this.#scheduler,
      bus,
      live: this.#live,
      setSessionCookie: (context, token) => this.#setSessionCookie(context, token),
    })
    this.#server = http.createServer({ requestTimeout: 30_000, headersTimeout: 15_000 }, (request, response) => {
      void this.#handle(request, response)
    })
  }

  get setupRequired(): boolean {
    return this.#accounts.setupRequired
  }

  async start(): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once('error', reject)
      this.#server.listen(this.#config.port, this.#config.host, () => {
        this.#server.off('error', reject)
        resolve()
      })
    })
    this.#prune()
    this.#pruneTimer = setInterval(() => this.#prune(), pruneEveryMs)
    this.#scheduler.start(this.#stores.monitors.list())
    this.#dispatcher.wake()
    return (this.#server.address() as AddressInfo).port
  }

  async stop(): Promise<void> {
    clearInterval(this.#pruneTimer)
    this.#live.closeAll()
    const closed = new Promise<void>((resolve) => this.#server.close(() => resolve()))
    this.#server.closeIdleConnections()
    this.#scheduler.stop()
    await this.#dispatcher.stop()
    this.#server.closeAllConnections()
    await closed
    this.#stores.db.close()
  }

  #prune(): void {
    const before = Date.now() - this.#config.retentionDays * dayMs
    try {
      this.#stores.history.prune(before)
      this.#stores.webhooks.prune(before)
    } catch (error) {
      this.#onFault(error)
    }
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    for (const [name, value] of Object.entries(securityHeaders)) response.setHeader(name, value)
    try {
      await this.#route(request, response)
    } catch (error) {
      if (!(error instanceof HttpError)) this.#onFault(error)
      if (response.headersSent) response.destroy()
      else sendError(response, error)
    }
  }

  async #route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!this.#hosts.has(request.headers.host ?? '')) {
      throw new HttpError(421, 'This server does not answer for that host name. See LUMENBOARD_ORIGIN')
    }
    const url = URL.parse(request.url ?? '/', 'http://local')
    if (!url) throw new HttpError(400, 'Malformed address')
    const method = request.method ?? 'GET'
    const match = this.#router.match(method, url.pathname)
    if (match === 'wrong-method') throw new HttpError(405, 'Method not allowed')
    if (match === null) {
      if (url.pathname.startsWith('/api/')) throw new HttpError(404, 'Not found')
      if (!safeMethods.has(method)) throw new HttpError(405, 'Method not allowed')
      await serveStatic(this.#config.webRoot, url.pathname, request, response)
      return
    }
    const session = this.#readSession(request)
    if (!safeMethods.has(method)) this.#assertSameOrigin(request)
    const context: Context = { request, response, url, id: match.id, session, body: undefined }
    if (match.route.access === 'member') {
      if (!session) throw new HttpError(401, 'Sign in to continue')
      if (!safeMethods.has(method)) this.#assertCsrf(request, session)
    }
    if (method === 'POST' || method === 'PUT') context.body = await readJson(request)
    const reply =
      match.route.access === 'member'
        ? await match.route.handle({ ...context, session: session as StoredSession })
        : await match.route.handle(context)
    if (reply) sendJson(response, reply.status ?? 200, reply.value)
  }

  #readSession(request: IncomingMessage): StoredSession | null {
    const token = readCookie(request, this.#cookieName)
    return token ? this.#accounts.findSession(token, Date.now()) : null
  }

  #assertSameOrigin(request: IncomingMessage): void {
    const origin = request.headers.origin
    const site = request.headers['sec-fetch-site']
    const allowed = origin === undefined ? site === undefined || site === 'same-origin' : this.#config.origins.includes(origin)
    if (!allowed) throw new HttpError(403, 'Request came from another site')
  }

  #assertCsrf(request: IncomingMessage, session: StoredSession): void {
    const sent = request.headers['x-csrf-token']
    if (typeof sent !== 'string' || !sameText(sent, session.csrfToken)) {
      throw new HttpError(403, 'Your session token is out of date. Reload the page')
    }
  }

  #setSessionCookie(context: Context, token: string | null): void {
    const parts = [`${this.#cookieName}=${token ?? ''}`, 'Path=/', 'HttpOnly', 'SameSite=Strict']
    parts.push(`Max-Age=${token === null ? 0 : sessionSeconds}`)
    if (this.#config.secureCookies) parts.push('Secure')
    context.response.setHeader('set-cookie', parts.join('; '))
  }
}
