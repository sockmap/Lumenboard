import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { resolve } from 'node:path'
import { parseNetworks } from './policy.ts'

export interface Config {
  host: string
  port: number
  dataFile: string
  webRoot: string
  address: string
  origins: string[]
  secureCookies: boolean
  allowedNetworks: string[]
  retentionDays: number
  retryDelayMs: number
  webhookRetryDelaysMs: number[] | undefined
  setupCode: string | null
}

function readInteger(env: NodeJS.ProcessEnv, name: string, fallback: number, low: number, high: number): number {
  const text = env[name]
  if (text === undefined || text === '') return fallback
  const value = Number(text)
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new Error(`${name} must be a whole number from ${low} to ${high}`)
  }
  return value
}

function readList(env: NodeJS.ProcessEnv, name: string): string[] {
  return (env[name] ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
}

function readOrigin(text: string): string {
  const url = URL.parse(text)
  if (!url || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error('LUMENBOARD_ORIGIN must be a full address such as https://status.example.com')
  }
  return url.origin
}

export function isLoopbackHost(host: string): boolean {
  return host === 'localhost' || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'))
}

function readWebhookDelays(env: NodeJS.ProcessEnv): number[] | undefined {
  const parts = readList(env, 'LUMENBOARD_WEBHOOK_RETRY_MS')
  if (parts.length === 0) return undefined
  const delays = parts.map(Number)
  if (delays.some((delay) => !Number.isInteger(delay) || delay < 100)) {
    throw new Error('LUMENBOARD_WEBHOOK_RETRY_MS must be a comma list of delays of at least 100')
  }
  return delays
}

export function loadConfig(env: NodeJS.ProcessEnv, webRoot: string): Config {
  const host = env['LUMENBOARD_HOST'] || '127.0.0.1'
  const port = readInteger(env, 'LUMENBOARD_PORT', 41700, 1, 65535)
  const origin = env['LUMENBOARD_ORIGIN'] ? readOrigin(env['LUMENBOARD_ORIGIN']) : null
  const exposed = !isLoopbackHost(host)
  if (exposed && !origin) {
    throw new Error('Set LUMENBOARD_ORIGIN to the address people will open when LUMENBOARD_HOST is not a loopback address')
  }
  const allowedNetworks = readList(env, 'LUMENBOARD_ALLOW_NETWORKS')
  parseNetworks(allowedNetworks)
  const address = origin ?? `http://${isIP(host) === 6 ? `[${host}]` : host}:${port}`
  const local = [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`]
  return {
    host,
    port,
    dataFile: resolve(env['LUMENBOARD_DATA'] || 'data/lumenboard.db'),
    webRoot,
    address,
    origins: [...new Set([...local, address])],
    secureCookies: origin?.startsWith('https:') ?? false,
    allowedNetworks,
    retentionDays: readInteger(env, 'LUMENBOARD_RETENTION_DAYS', 35, 1, 400),
    retryDelayMs: readInteger(env, 'LUMENBOARD_RETRY_DELAY_MS', 2_000, 100, 60_000),
    webhookRetryDelaysMs: readWebhookDelays(env),
    setupCode: exposed || origin ? randomBytes(6).toString('hex') : null,
  }
}
