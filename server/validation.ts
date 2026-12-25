import type { MonitorConfig, MonitorKind, StatusPageSettings } from '../shared/types.ts'
import { parseStatusRanges } from './checks/status.ts'
import { HttpError } from './errors.ts'
import { canonicalHost } from './policy.ts'

type Body = Record<string, unknown>

function hasControlCharacters(text: string): boolean {
  return [...text].some((character) => {
    const code = character.charCodeAt(0)
    return code === 127 || (code < 32 && character !== '\n' && character !== '\t')
  })
}

export class FieldReader {
  readonly #body: Body
  readonly #errors: Record<string, string> = {}

  constructor(body: unknown) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new HttpError(400, 'Send a JSON object')
    }
    this.#body = body as Body
  }

  fail(field: string, message: string): void {
    this.#errors[field] ??= message
  }

  text(field: string, limits: { min?: number; max: number }): string {
    const value = this.#body[field] ?? ''
    if (typeof value !== 'string') {
      this.fail(field, 'Must be text')
      return ''
    }
    const trimmed = value.trim()
    if (trimmed.length < (limits.min ?? 0)) this.fail(field, limits.min === 1 ? 'Required' : `At least ${limits.min} characters`)
    if (trimmed.length > limits.max) this.fail(field, `At most ${limits.max} characters`)
    if (hasControlCharacters(trimmed)) this.fail(field, 'Contains control characters')
    return trimmed
  }

  secret(field: string, limits: { min: number; max: number }): string {
    const value = this.#body[field]
    if (typeof value !== 'string' || value.length < limits.min) {
      this.fail(field, limits.min === 1 ? 'Required' : `At least ${limits.min} characters`)
      return ''
    }
    if (value.length > limits.max) this.fail(field, `At most ${limits.max} characters`)
    return value
  }

  integer(field: string, fallback: number, low: number, high: number): number {
    const value = this.#body[field] ?? fallback
    if (typeof value !== 'number' || !Number.isInteger(value) || value < low || value > high) {
      this.fail(field, `A whole number from ${low} to ${high}`)
      return fallback
    }
    return value
  }

  flag(field: string, fallback: boolean): boolean {
    const value = this.#body[field] ?? fallback
    if (typeof value !== 'boolean') {
      this.fail(field, 'Must be true or false')
      return fallback
    }
    return value
  }

  choice<T extends string>(field: string, options: readonly T[], fallback: T): T {
    const value = this.#body[field] ?? fallback
    const found = options.find((option) => option === value)
    if (!found) this.fail(field, `One of ${options.join(', ')}`)
    return found ?? fallback
  }

  attempt<T>(field: string, fallback: T, work: () => T): T {
    if (this.#errors[field]) return fallback
    try {
      return work()
    } catch (error) {
      this.fail(field, error instanceof Error ? error.message : 'Invalid value')
      return fallback
    }
  }

  finish(): void {
    if (Object.keys(this.#errors).length > 0) {
      throw new HttpError(422, 'Some fields need attention', { fields: this.#errors })
    }
  }
}

export function normaliseUrl(text: string): string {
  const url = URL.parse(text)
  if (!url || !['http:', 'https:'].includes(url.protocol)) throw new Error('Enter a full http:// or https:// address')
  if (url.username !== '' || url.password !== '') throw new Error('Addresses with a username or password are not accepted')
  url.hash = ''
  return url.href
}

const kinds: readonly MonitorKind[] = ['http', 'tcp', 'tls']

export function readMonitorConfig(body: unknown): MonitorConfig {
  const reader = new FieldReader(body)
  const kind = reader.choice('kind', kinds, 'http')
  const target = reader.text('target', { min: 1, max: 2000 })
  const config: MonitorConfig = {
    name: reader.text('name', { min: 1, max: 80 }),
    kind,
    target: reader.attempt('target', '', () => (kind === 'http' ? normaliseUrl(target) : canonicalHost(target))),
    port: kind === 'http' ? 0 : reader.integer('port', 443, 1, 65535),
    method: reader.choice('method', ['GET', 'HEAD'], 'GET'),
    expectedStatus: reader.text('expectedStatus', { max: 100 }) || '200-299',
    keyword: kind === 'http' ? reader.text('keyword', { max: 200 }) : '',
    followRedirects: reader.flag('followRedirects', true),
    verifyCertificate: reader.flag('verifyCertificate', true),
    warnDays: reader.integer('warnDays', 14, 0, 365),
    slowMs: reader.integer('slowMs', 0, 0, 60_000),
    intervalSeconds: reader.integer('intervalSeconds', 60, 10, 86_400),
    timeoutMs: reader.integer('timeoutMs', 10_000, 500, 30_000),
    retries: reader.integer('retries', 1, 0, 5),
    failureThreshold: reader.integer('failureThreshold', 2, 1, 10),
    recoveryThreshold: reader.integer('recoveryThreshold', 2, 1, 10),
    isPublic: reader.flag('isPublic', false),
  }
  reader.attempt('expectedStatus', null, () => parseStatusRanges(config.expectedStatus))
  if (config.method === 'HEAD' && config.keyword !== '') reader.fail('keyword', 'A HEAD request has no body to search')
  reader.finish()
  return config
}

export function readCredentials(body: unknown, minimumPassword: number): { username: string; password: string } {
  const reader = new FieldReader(body)
  const username = reader.text('username', { min: 1, max: 64 })
  const password = reader.secret('password', { min: minimumPassword, max: 256 })
  reader.finish()
  return { username, password }
}

export function readWebhook(body: unknown): { name: string; url: string; enabled: boolean } {
  const reader = new FieldReader(body)
  const url = reader.text('url', { min: 1, max: 2000 })
  const input = {
    name: reader.text('name', { min: 1, max: 80 }),
    url: reader.attempt('url', '', () => normaliseUrl(url)),
    enabled: reader.flag('enabled', true),
  }
  reader.finish()
  return input
}

export function readNote(body: unknown): { message: string; isPublic: boolean } {
  const reader = new FieldReader(body)
  const note = { message: reader.text('message', { min: 1, max: 2000 }), isPublic: reader.flag('isPublic', false) }
  reader.finish()
  return note
}

export function readStatusPage(body: unknown): StatusPageSettings {
  const reader = new FieldReader(body)
  const settings = {
    title: reader.text('title', { min: 1, max: 80 }),
    description: reader.text('description', { max: 300 }),
    enabled: reader.flag('enabled', true),
  }
  reader.finish()
  return settings
}
