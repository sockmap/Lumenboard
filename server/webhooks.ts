import { createHmac, timingSafeEqual } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import type { Webhook } from '../shared/types.ts'
import { pinnedLookup, withDeadline } from './checks/connect.ts'
import { describeError } from './errors.ts'
import type { EventBus } from './events.ts'
import { stripBrackets, type TargetPolicy } from './policy.ts'
import type { PendingDelivery, WebhookStore } from './store/webhooks.ts'

export const retryDelaysMs = [5_000, 30_000, 120_000, 600_000, 3_600_000]
const requestTimeoutMs = 10_000
const maxConcurrent = 4
const maxSleepMs = 60_000
const faultPauseMs = 30_000

export function signBody(secret: string, timestampSeconds: number, body: string): string {
  const digest = createHmac('sha256', secret).update(`${timestampSeconds}.${body}`).digest('hex')
  return `t=${timestampSeconds},v1=${digest}`
}

export function verifySignature(
  secret: string,
  header: string,
  body: string,
  nowSeconds: number,
  toleranceSeconds = 300,
): boolean {
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header)
  if (!match) return false
  const timestamp = Number(match[1])
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false
  return timingSafeEqual(Buffer.from(header), Buffer.from(signBody(secret, timestamp, body)))
}

async function post(webhook: Webhook, delivery: PendingDelivery, policy: TargetPolicy, now: number): Promise<number> {
  return withDeadline(requestTimeoutMs, async (signal) => {
    const url = new URL(webhook.url)
    const addresses = await policy.resolve(stripBrackets(url.hostname))
    signal.throwIfAborted()
    return new Promise<number>((resolve, reject) => {
      const client = url.protocol === 'https:' ? https : http
      const request = client.request(url, {
        method: 'POST',
        agent: false,
        lookup: pinnedLookup(addresses),
        signal,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(delivery.body),
          'user-agent': 'Lumenboard/1.0',
          'lumenboard-event': delivery.event,
          'lumenboard-delivery': String(delivery.id),
          'lumenboard-signature': signBody(webhook.secret, Math.floor(now / 1000), delivery.body),
        },
      })
      request.on('error', reject)
      request.on('response', (response) => {
        resolve(response.statusCode ?? 0)
        response.destroy()
      })
      request.end(delivery.body)
    })
  })
}

export interface DispatcherOptions {
  store: WebhookStore
  policy: TargetPolicy
  bus: EventBus
  onFault: (error: unknown) => void
  retryDelays?: readonly number[]
}

export class Dispatcher {
  readonly #store: WebhookStore
  readonly #policy: TargetPolicy
  readonly #bus: EventBus
  readonly #retryDelays: readonly number[]
  readonly #inFlight = new Map<number, Promise<void>>()
  readonly #onFault: (error: unknown) => void
  #pausedUntil = 0
  #timer: NodeJS.Timeout | undefined
  #stopped = false
  #unsubscribe: () => void

  constructor(options: DispatcherOptions) {
    this.#store = options.store
    this.#policy = options.policy
    this.#bus = options.bus
    this.#onFault = options.onFault
    this.#retryDelays = options.retryDelays ?? retryDelaysMs
    this.#unsubscribe = options.bus.subscribe((message) => {
      if (message.topic === 'webhooks') this.wake()
    })
  }

  wake(): void {
    if (this.#stopped) return
    clearTimeout(this.#timer)
    const now = Date.now()
    if (now < this.#pausedUntil) {
      this.#timer = setTimeout(() => this.wake(), this.#pausedUntil - now)
      return
    }
    const room = maxConcurrent - this.#inFlight.size
    const due = this.#store.due(now, maxConcurrent * 2).filter((delivery) => !this.#inFlight.has(delivery.id))
    for (const delivery of due.slice(0, room)) this.#start(delivery)
    const next = this.#store.nextDueAfter(now)
    if (next === null) return
    const wait = Math.min(maxSleepMs, Math.max(50, next - now))
    this.#timer = setTimeout(() => this.wake(), wait)
  }

  async stop(): Promise<void> {
    this.#stopped = true
    this.#unsubscribe()
    clearTimeout(this.#timer)
    await Promise.all(this.#inFlight.values())
  }

  #start(delivery: PendingDelivery): void {
    const work = this.#deliver(delivery)
      .catch((error: unknown) => {
        this.#pausedUntil = Date.now() + faultPauseMs
        this.#onFault(error)
      })
      .finally(() => {
        this.#inFlight.delete(delivery.id)
        this.#bus.publish('webhooks', delivery.webhookId)
      })
    this.#inFlight.set(delivery.id, work)
  }

  async #deliver(delivery: PendingDelivery): Promise<void> {
    const webhook = this.#store.find(delivery.webhookId)
    if (!webhook) return
    const answer = await post(webhook, delivery, this.#policy, Date.now()).catch(describeError)
    if (typeof answer === 'string') this.#fail(delivery, null, answer)
    else if (answer >= 200 && answer < 300) this.#store.markDelivered(delivery.id, answer, Date.now())
    else this.#fail(delivery, answer, `Endpoint answered HTTP ${answer}`)
  }

  #fail(delivery: PendingDelivery, status: number | null, message: string): void {
    const now = Date.now()
    const delay = this.#retryDelays[delivery.attempts]
    this.#store.markAttemptFailed(delivery.id, status, message, delay === undefined ? null : now + delay, now)
  }
}
