import http from 'node:http'
import https from 'node:https'
import type { TLSSocket } from 'node:tls'
import type { MonitorConfig } from '../../shared/types.ts'
import { stripBrackets, type TargetPolicy } from '../policy.ts'
import { resolvePinned } from './connect.ts'
import { matchesStatus } from './status.ts'
import type { CheckResult } from './types.ts'

const maxRedirects = 5
const maxBodyBytes = 1024 * 1024
const redirectCodes = new Set([301, 302, 303, 307, 308])

interface Exchange {
  response: http.IncomingMessage
  certExpiresAt: number | null
}

function readCertExpiry(response: http.IncomingMessage): number | null {
  const socket = response.socket as Partial<TLSSocket>
  if (typeof socket.getPeerCertificate !== 'function') return null
  const expiry = Date.parse(socket.getPeerCertificate().valid_to)
  return Number.isNaN(expiry) ? null : expiry
}

async function exchange(url: URL, config: MonitorConfig, policy: TargetPolicy, signal: AbortSignal): Promise<Exchange> {
  const lookup = await resolvePinned(policy, stripBrackets(url.hostname), signal)
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http
    const request = client.request(url, {
      method: config.method,
      agent: false,
      lookup,
      signal,
      rejectUnauthorized: config.verifyCertificate,
      headers: { 'user-agent': 'Lumenboard/1.0', accept: '*/*', 'accept-encoding': 'identity' },
    })
    request.on('error', reject)
    request.on('response', (response) => resolve({ response, certExpiresAt: readCertExpiry(response) }))
    request.end()
  })
}

async function bodyContains(response: http.IncomingMessage, keyword: string): Promise<boolean> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of response) {
    const buffer = chunk as Buffer
    chunks.push(buffer)
    size += buffer.length
    if (size >= maxBodyBytes) break
  }
  return Buffer.concat(chunks).toString('utf8').includes(keyword)
}

function redirectTarget(response: http.IncomingMessage, current: URL): URL | null {
  const location = response.headers.location
  if (!redirectCodes.has(response.statusCode ?? 0) || !location) return null
  const next = URL.parse(location, current)
  if (!next || !['http:', 'https:'].includes(next.protocol)) throw new Error('Redirected to an unsupported address')
  return next
}

async function follow(config: MonitorConfig, policy: TargetPolicy, signal: AbortSignal): Promise<Exchange> {
  let url = new URL(config.target)
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const result = await exchange(url, config, policy, signal)
    const next = config.followRedirects ? redirectTarget(result.response, url) : null
    if (!next) return result
    result.response.destroy()
    url = next
  }
  throw new Error(`Gave up after ${maxRedirects} redirects`)
}

export async function checkHttp(
  config: MonitorConfig,
  policy: TargetPolicy,
  signal: AbortSignal,
): Promise<CheckResult> {
  const startedAt = performance.now()
  const { response, certExpiresAt } = await follow(config, policy, signal)
  const latencyMs = Math.round((performance.now() - startedAt) * 10) / 10
  const statusCode = response.statusCode ?? 0
  const base = { latencyMs, statusCode, certExpiresAt }
  try {
    if (!matchesStatus(config.expectedStatus, statusCode)) {
      return { ...base, outcome: 'down', message: `HTTP ${statusCode}, expected ${config.expectedStatus}` }
    }
    if (config.keyword !== '' && !(await bodyContains(response, config.keyword))) {
      return { ...base, outcome: 'down', message: 'Expected text is missing from the response' }
    }
  } finally {
    response.destroy()
  }
  if (config.slowMs > 0 && latencyMs > config.slowMs) {
    return { ...base, outcome: 'degraded', message: `Answered in ${Math.round(latencyMs)} ms, limit ${config.slowMs} ms` }
  }
  return { ...base, outcome: 'ok', message: `HTTP ${statusCode}` }
}
