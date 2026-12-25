import type { LookupFunction } from 'node:net'
import type { ResolvedAddress, TargetPolicy } from '../policy.ts'

export function pinnedLookup(addresses: ResolvedAddress[]): LookupFunction {
  return (_hostname, options, callback) => {
    const first = addresses[0]
    if (!first) {
      callback(new Error('No address available'), '', 4)
      return
    }
    if (options.all) callback(null, addresses)
    else callback(null, first.address, first.family)
  }
}

export class CheckTimeout extends Error {
  constructor(timeoutMs: number) {
    super(`No answer within ${timeoutMs} ms`)
    this.name = 'TimeoutError'
  }
}

export async function withDeadline<T>(timeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const expiry = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new CheckTimeout(timeoutMs)
      reject(error)
      controller.abort(error)
    }, timeoutMs)
  })
  const work = run(controller.signal)
  work.catch(() => undefined)
  try {
    return await Promise.race([work, expiry])
  } finally {
    clearTimeout(timer)
  }
}

export async function resolvePinned(policy: TargetPolicy, host: string, signal: AbortSignal): Promise<LookupFunction> {
  const addresses = await policy.resolve(host)
  signal.throwIfAborted()
  return pinnedLookup(addresses)
}
