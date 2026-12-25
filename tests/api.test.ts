import assert from 'node:assert/strict'
import http from 'node:http'
import { after, before, test } from 'node:test'
import { App } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'
import type { IncidentDetail, Incident, MonitorDetail, MonitorSummary, PublicStatus, SessionView, Webhook, Delivery } from '../shared/types.ts'
import { startHttp, waitFor, type LocalServer } from './support/servers.ts'

const port = 41711
const origin = `http://127.0.0.1:${port}`
const password = 'a sturdy test password'

let app: App
let site: LocalServer
let hook: LocalServer
let healthy = true
const hookBodies: string[] = []
let cookie = ''
let csrf = ''

interface Reply<T> {
  status: number
  headers: Headers
  value: T
}

async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply<T>> {
  const response = await fetch(origin + path, {
    method,
    headers: { cookie, origin, 'x-csrf-token': csrf, 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
  return { status: response.status, headers: response.headers, value: (await response.json()) as T }
}

function rawStatus(headers: Record<string, string>, path = '/api/session'): Promise<number> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path, headers, agent: false }, (response) => {
        response.resume()
        resolve(response.statusCode ?? 0)
      })
      .on('error', reject)
  })
}

function adopt(reply: Reply<SessionView>): void {
  cookie = (reply.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  csrf = reply.value.csrfToken ?? ''
}

before(async () => {
  site = await startHttp((_request, response) => response.writeHead(healthy ? 200 : 500).end())
  hook = await startHttp((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString()))
    request.on('end', () => {
      hookBodies.push(body)
      response.writeHead(204).end()
    })
  })
  const env = { LUMENBOARD_PORT: String(port), LUMENBOARD_ALLOW_NETWORKS: '127.0.0.0/8', LUMENBOARD_RETRY_DELAY_MS: '100' }
  app = new App({ ...loadConfig(env, 'missing-web-root'), dataFile: ':memory:' }, { onFault: (error) => assert.fail(String(error)) })
  await app.start()
})

after(async () => {
  await app.stop()
  await site.close()
  await hook.close()
})

test('first run asks for setup and rejects weak passwords', async () => {
  const session = await call<SessionView>('GET', '/api/session')
  assert.deepEqual(session.value, { setupRequired: true, setupCodeRequired: false, username: null, csrfToken: null })
  assert.equal((await call('POST', '/api/setup', { username: 'keeper', password: 'short' })).status, 422)
})

test('setup creates the account and a protected cookie, once', async () => {
  const reply = await call<SessionView>('POST', '/api/setup', { username: 'keeper', password })
  assert.equal(reply.status, 200)
  const header = reply.headers.get('set-cookie') ?? ''
  assert.match(header, /HttpOnly/)
  assert.match(header, /SameSite=Strict/)
  adopt(reply)
  assert.equal(reply.value.username, 'keeper')
  assert.equal((await call('POST', '/api/setup', { username: 'intruder', password })).status, 409)
})

test('member routes need a session', async () => {
  for (const path of ['/api/monitors', '/api/incidents', '/api/webhooks', '/api/settings', '/api/events']) {
    assert.equal((await call('GET', path, undefined, { cookie: '' })).status, 401, path)
  }
  assert.equal((await call('GET', '/api/monitors', undefined, { cookie: 'lumenboard=forged' })).status, 401)
})

test('changes need the csrf token, a trusted origin and json', async () => {
  const body = { title: 'Status', description: '', enabled: true }
  assert.equal((await call('PUT', '/api/settings', body, { 'x-csrf-token': 'wrong' })).status, 403)
  assert.equal((await call('PUT', '/api/settings', body, { 'x-csrf-token': '' })).status, 403)
  assert.equal((await call('PUT', '/api/settings', body, { origin: 'https://evil.example' })).status, 403)
  assert.equal((await call('POST', '/api/login', { username: 'a', password }, { origin: 'null' })).status, 403)
  assert.equal((await call('PUT', '/api/settings', body, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await call('PUT', '/api/settings', '{"title":')).status, 400)
  assert.equal((await call('PUT', '/api/settings', { title: 'x'.repeat(70_000) })).status, 413)
  assert.equal((await call('PUT', '/api/settings', body)).status, 200)
})

test('unknown host names are refused, which stops dns rebinding', async () => {
  assert.equal(await rawStatus({ host: `127.0.0.1:${port}` }), 200)
  assert.equal(await rawStatus({ host: `localhost:${port}` }), 200)
  assert.equal(await rawStatus({ host: `evil.example:${port}` }), 421)
})

test('responses carry security headers', async () => {
  const { headers } = await call('GET', '/api/session')
  assert.match(headers.get('content-security-policy') ?? '', /default-src 'self'/)
  assert.equal(headers.get('x-frame-options'), 'DENY')
  assert.equal(headers.get('x-content-type-options'), 'nosniff')
  assert.equal(headers.get('cache-control'), 'no-store')
})

test('unknown routes and methods answer clearly', async () => {
  assert.equal((await call('GET', '/api/nothing')).status, 404)
  assert.equal((await call('GET', '/api/monitors/abc')).status, 404)
  assert.equal((await call('GET', '/api/monitors/999')).status, 404)
  assert.equal((await call('PUT', '/api/monitors', {})).status, 405)
  assert.equal((await call('GET', '/api/monitors?range=9y')).status, 400)
  assert.equal((await call('GET', '/missing.js')).status, 404)
  assert.equal((await call('GET', '/')).status, 503)
})

test('blocked targets are refused with the reason on the field', async () => {
  const reply = await call<{ fields: Record<string, string> }>('POST', '/api/monitors', {
    name: 'Metadata',
    target: 'http://169.254.169.254/latest/meta-data/',
  })
  assert.equal(reply.status, 422)
  assert.match(reply.value.fields['target'] ?? '', /never contacts/)
  const lan = await call<{ fields: Record<string, string> }>('POST', '/api/webhooks', { name: 'Lan', url: 'http://192.168.0.1/' })
  assert.match(lan.value.fields['url'] ?? '', /outside the networks/)
})

test('an outage runs from failure to recovery through the whole system', async () => {
  const webhook = await call<Webhook>('POST', '/api/webhooks', { name: 'Ops', url: `http://127.0.0.1:${hook.port}/` })
  assert.equal(webhook.status, 201)
  assert.match(webhook.value.secret, /^lbs_/)

  const created = await call<MonitorSummary>('POST', '/api/monitors', {
    name: 'Shop',
    target: `http://127.0.0.1:${site.port}/`,
    intervalSeconds: 3600,
    failureThreshold: 2,
    recoveryThreshold: 2,
    retries: 1,
    isPublic: true,
  })
  assert.equal(created.status, 201)
  const id = created.value.id
  const read = async () => (await call<MonitorDetail>('GET', `/api/monitors/${id}`)).value
  await waitFor(async () => (await read()).status === 'up')

  healthy = false
  await call('POST', `/api/monitors/${id}/check`, {})
  assert.equal((await read()).suspect, true)
  await call('POST', `/api/monitors/${id}/check`, {})
  const down = await read()
  assert.equal(down.status, 'down')
  assert.equal(down.recentChecks[0]?.attempts, 2)
  const incidentId = down.openIncidentId ?? 0

  const noted = await call<IncidentDetail>('POST', `/api/incidents/${incidentId}/notes`, { message: 'Rolling back', isPublic: true })
  assert.equal(noted.status, 201)
  await call('POST', `/api/incidents/${incidentId}/notes`, { message: 'Secret internal detail', isPublic: false })
  assert.equal((await call('POST', `/api/incidents/${incidentId}/acknowledge`, {})).status, 200)
  assert.equal((await call('POST', `/api/incidents/${incidentId}/acknowledge`, {})).status, 409)

  healthy = true
  await call('POST', `/api/monitors/${id}/check`, {})
  await call('POST', `/api/monitors/${id}/check`, {})
  const recovered = await read()
  assert.equal(recovered.status, 'up')
  assert.equal(recovered.openIncidentId, null)
  assert.equal(recovered.uptimes.day, 3 / 5)
  assert.equal(recovered.incidents.length, 1)

  const list = await call<Incident[]>('GET', '/api/incidents')
  assert.ok(list.value[0]?.resolvedAt)
  await waitFor(() => hookBodies.length === 2)
  assert.deepEqual(hookBodies.map((body) => (JSON.parse(body) as { event: string }).event).sort(), ['incident.opened', 'incident.resolved'])
  const deliveries = await call<Delivery[]>('GET', `/api/webhooks/${webhook.value.id}/deliveries`)
  assert.equal(deliveries.value.length, 2)
})

test('the public page shows only what was chosen to be public', async () => {
  await call('POST', '/api/monitors', { name: 'Hidden one', target: `http://127.0.0.1:${site.port}/`, intervalSeconds: 3600 })
  const reply = await call<PublicStatus>('GET', '/api/status', undefined, { cookie: '' })
  const text = JSON.stringify(reply.value)
  assert.deepEqual(reply.value.monitors.map((monitor) => monitor.name), ['Shop'])
  assert.ok(text.includes('Rolling back'))
  for (const secret of ['Secret internal detail', '127.0.0.1', String(site.port), 'Hidden one', 'HTTP 500']) {
    assert.equal(text.includes(secret), false, secret)
  }
  await call('PUT', '/api/settings', { title: 'Status', description: '', enabled: false })
  assert.equal((await call('GET', '/api/status', undefined, { cookie: '' })).status, 404)
  assert.equal((await call('GET', '/api/status/events', undefined, { cookie: '' })).status, 404)
})

test('live streams report changes and end with the session', async () => {
  const login = await call<SessionView>('POST', '/api/login', { username: 'keeper', password }, { cookie: '' })
  const streamCookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  const response = await fetch(`${origin}/api/events`, { headers: { cookie: streamCookie } })
  assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8')
  let text = ''
  let ended = false
  const reading = (async () => {
    const decoder = new TextDecoder()
    for await (const chunk of response.body ?? []) text += decoder.decode(chunk as Uint8Array)
    ended = true
  })()
  await call('PUT', '/api/settings', { title: 'Live', description: '', enabled: true })
  await waitFor(() => text.includes('"topic":"settings"'))
  await call('POST', '/api/logout', {}, { cookie: streamCookie, 'x-csrf-token': login.value.csrfToken ?? '' })
  await call('PUT', '/api/settings', { title: 'Live again', description: '', enabled: true })
  await waitFor(() => ended)
  await reading
})

test('pause and resume control checking', async () => {
  const list = await call<MonitorSummary[]>('GET', '/api/monitors')
  const id = list.value[0]?.id ?? 0
  assert.equal((await call<MonitorSummary>('POST', `/api/monitors/${id}/pause`, {})).value.status, 'paused')
  assert.equal((await call('POST', `/api/monitors/${id}/check`, {})).status, 409)
  await call('POST', `/api/monitors/${id}/resume`, {})
  await waitFor(async () => (await call<MonitorDetail>('GET', `/api/monitors/${id}`)).value.status === 'up')
  assert.equal((await call('DELETE', `/api/monitors/${id}`)).status, 200)
  assert.equal((await call('GET', `/api/monitors/${id}`)).status, 404)
})

test('changing the password needs the current one', async () => {
  const next = 'another sturdy password'
  assert.equal((await call('POST', '/api/password', { currentPassword: 'nope', newPassword: next })).status, 422)
  assert.equal((await call('POST', '/api/password', { currentPassword: password, newPassword: next })).status, 200)
  assert.equal((await call('POST', '/api/login', { username: 'keeper', password }, { cookie: '' })).status, 401)
  assert.equal((await call('POST', '/api/login', { username: 'keeper', password: next }, { cookie: '' })).status, 200)
})

test('repeated bad logins are throttled even when sent together', async () => {
  const attempts = await Promise.all(
    Array.from({ length: 12 }, () => call('POST', '/api/login', { username: 'keeper', password: 'guess' }, { cookie: '' })),
  )
  const statuses = attempts.map((attempt) => attempt.status)
  assert.equal(statuses.filter((status) => status === 401).length, 5)
  assert.equal(statuses.filter((status) => status === 429).length, 7)
  const blocked = await call<{ retryAfterSeconds: number }>('POST', '/api/login', { username: 'keeper', password: 'guess' }, { cookie: '' })
  assert.ok(blocked.value.retryAfterSeconds > 0)
  assert.equal(blocked.headers.get('retry-after'), String(blocked.value.retryAfterSeconds))
})
