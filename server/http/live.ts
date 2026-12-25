import type { ServerResponse } from 'node:http'
import type { EventBus } from '../events.ts'
import { HttpError } from '../errors.ts'

const heartbeatMs = 15_000
const publicRefreshMs = 1_000

export interface LiveLimits {
  members: number
  visitors: number
}

function openStream(response: ServerResponse): void {
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
  })
  response.write('retry: 2000\n\n')
}

export class LiveStreams {
  readonly #bus: EventBus
  readonly #limits: LiveLimits
  readonly #members = new Set<ServerResponse>()
  readonly #visitors = new Set<ServerResponse>()

  constructor(bus: EventBus, limits: LiveLimits = { members: 40, visitors: 200 }) {
    this.#bus = bus
    this.#limits = limits
  }

  addMember(response: ServerResponse, isActive: () => boolean): void {
    this.#admit(this.#members, this.#limits.members)
    openStream(response)
    const unsubscribe = this.#bus.subscribe((message) => {
      if (isActive()) response.write(`data: ${JSON.stringify(message)}\n\n`)
      else response.end()
    })
    this.#track(this.#members, response, isActive, unsubscribe)
  }

  addVisitor(response: ServerResponse): void {
    this.#admit(this.#visitors, this.#limits.visitors)
    openStream(response)
    let pending: NodeJS.Timeout | undefined
    const unsubscribe = this.#bus.subscribe((message) => {
      if (message.topic === 'webhooks') return
      pending ??= setTimeout(() => {
        pending = undefined
        response.write('data: {}\n\n')
      }, publicRefreshMs)
    })
    this.#track(this.#visitors, response, () => true, () => {
      clearTimeout(pending)
      unsubscribe()
    })
  }

  closeAll(): void {
    for (const response of [...this.#members, ...this.#visitors]) response.end()
  }

  #admit(group: Set<ServerResponse>, limit: number): void {
    if (group.size >= limit) throw new HttpError(503, 'Too many live connections', { retryAfterSeconds: 30 })
  }

  #track(
    group: Set<ServerResponse>,
    response: ServerResponse,
    isActive: () => boolean,
    release: () => void,
  ): void {
    group.add(response)
    const heartbeat = setInterval(() => {
      if (isActive()) response.write(': alive\n\n')
      else response.end()
    }, heartbeatMs)
    const close = () => {
      clearInterval(heartbeat)
      release()
      group.delete(response)
    }
    response.once('close', close)
  }
}
