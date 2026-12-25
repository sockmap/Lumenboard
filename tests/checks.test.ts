import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { probe } from '../server/checks/index.ts'
import { judgeCertificate } from '../server/checks/tls.ts'
import { matchesStatus, parseStatusRanges } from '../server/checks/status.ts'
import { TargetPolicy } from '../server/policy.ts'
import { selfSigned } from './support/certificate.ts'
import { monitorConfig } from './support/fixtures.ts'
import { startHttp, startTcp, startTls, type LocalServer } from './support/servers.ts'

const dayMs = 86_400_000
const local = new TargetPolicy(['127.0.0.0/8'])
const servers: LocalServer[] = []

async function keep(server: Promise<LocalServer>): Promise<number> {
  const started = await server
  servers.push(started)
  return started.port
}

after(async () => {
  await Promise.all(servers.map((server) => server.close()))
})

const requests: Record<string, number> = {}
const site = await keep(
  startHttp((request, response) => {
    const path = request.url ?? '/'
    requests[path] = (requests[path] ?? 0) + 1
    if (path === '/ok') response.end('all systems glow')
    else if (path === '/broken') response.writeHead(503).end()
    else if (path === '/second-try') response.writeHead(requests[path] === 1 ? 500 : 200).end()
    else if (path === '/hop') response.writeHead(302, { location: '/ok' }).end()
    else if (path === '/loop') response.writeHead(302, { location: '/loop' }).end()
    else if (path === '/metadata') response.writeHead(302, { location: 'http://169.254.169.254/latest/' }).end()
    else if (path === '/file') response.writeHead(302, { location: 'file:///etc/passwd' }).end()
    else if (path === '/slow') setTimeout(() => response.end('late'), 150)
    else if (path === '/silent') return
    else if (path === '/drip') response.write('partial')
    else response.writeHead(404).end()
  }),
)

const at = (path: string, overrides = {}) =>
  probe(monitorConfig({ target: `http://127.0.0.1:${site}${path}`, ...overrides }), local, 10)

test('http success reports status and latency', async () => {
  const result = await at('/ok')
  assert.equal(result.outcome, 'ok')
  assert.equal(result.statusCode, 200)
  assert.equal(result.attempts, 1)
  assert.ok(result.latencyMs !== null && result.latencyMs > 0)
})

test('http status outside the expected range is down', async () => {
  const result = await at('/broken')
  assert.equal(result.outcome, 'down')
  assert.equal(result.message, 'HTTP 503, expected 200-299')
  assert.equal((await at('/broken', { expectedStatus: '503' })).outcome, 'ok')
})

test('retries recover from a single bad answer and are counted', async () => {
  const result = await at('/second-try', { retries: 2 })
  assert.equal(result.outcome, 'ok')
  assert.equal(result.attempts, 2)
})

test('retries stop at the configured limit', async () => {
  requests['/broken'] = 0
  const result = await at('/broken', { retries: 2 })
  assert.equal(result.attempts, 3)
  assert.equal(requests['/broken'], 3)
})

test('keyword must appear in the body', async () => {
  assert.equal((await at('/ok', { keyword: 'glow' })).outcome, 'ok')
  assert.match((await at('/ok', { keyword: 'absent' })).message, /missing/)
})

test('a body that never finishes hits the deadline', async () => {
  const result = await at('/drip', { keyword: 'whole', timeoutMs: 500 })
  assert.equal(result.message, 'No answer within 500 ms')
})

test('redirects are followed only when enabled', async () => {
  assert.equal((await at('/hop')).statusCode, 200)
  assert.equal((await at('/hop', { followRedirects: false })).statusCode, 302)
  assert.match((await at('/loop')).message, /5 redirects/)
})

test('redirects are held to the target policy', async () => {
  const result = await at('/metadata')
  assert.equal(result.outcome, 'down')
  assert.match(result.message, /169\.254\.169\.254 is in a reserved range/)
  assert.match((await at('/file')).message, /unsupported address/)
})

test('slow answers are degraded', async () => {
  const result = await at('/slow', { slowMs: 50 })
  assert.equal(result.outcome, 'degraded')
  assert.equal((await at('/slow', { slowMs: 1900 })).outcome, 'ok')
})

test('silence is reported as a timeout', async () => {
  const result = await at('/silent', { timeoutMs: 500 })
  assert.equal(result.outcome, 'down')
  assert.equal(result.message, 'No answer within 500 ms')
})

test('nothing is contacted when the policy forbids it', async () => {
  requests['/ok'] = 0
  const target = `http://127.0.0.1:${site}/ok`
  const result = await probe(monitorConfig({ target }), new TargetPolicy([]), 10)
  assert.match(result.message, /outside the networks/)
  const named = new TargetPolicy([], async () => [{ address: '127.0.0.1', family: 4 }])
  await probe(monitorConfig({ target: `http://looks-public.example:${site}/ok` }), named, 10)
  assert.equal(requests['/ok'], 0)
})

test('connections go to the address that was checked', async () => {
  const pinned = new TargetPolicy(['127.0.0.0/8'], async () => [{ address: '127.0.0.1', family: 4 }])
  const config = monitorConfig({ target: `http://made-up-name.example:${site}/ok` })
  assert.equal((await probe(config, pinned, 10)).outcome, 'ok')
})

test('tcp checks see open and closed ports', async () => {
  const server = await startTcp()
  const config = monitorConfig({ kind: 'tcp', target: '127.0.0.1', port: server.port })
  assert.equal((await probe(config, local, 10)).outcome, 'ok')
  await server.close()
  const refused = await probe(config, local, 10)
  assert.equal(refused.outcome, 'down')
  assert.equal(refused.message, 'Connection refused')
})

async function tlsCheck(startDays: number, endDays: number, overrides = {}) {
  const now = Date.now()
  const pair = selfSigned('localhost', now + startDays * dayMs, now + endDays * dayMs + 3_600_000)
  const port = await keep(startTls(pair))
  return probe(monitorConfig({ kind: 'tls', target: '127.0.0.1', port, verifyCertificate: false, ...overrides }), local, 10)
}

test('tls checks read the expiry date', async () => {
  const result = await tlsCheck(-1, 60)
  assert.equal(result.outcome, 'ok')
  assert.equal(result.message, 'Certificate expires in 60 days')
  assert.ok(Math.abs((result.certExpiresAt ?? 0) - Date.now() - 60 * dayMs) < 2 * 3_600_000)
})

test('tls checks warn before expiry and fail after it', async () => {
  assert.equal((await tlsCheck(-1, 5)).outcome, 'degraded')
  const expired = await tlsCheck(-30, -2)
  assert.equal(expired.outcome, 'down')
  assert.equal(expired.message, 'Certificate has expired')
  assert.match((await tlsCheck(3, 60)).message, /not valid yet/)
})

test('tls checks report an untrusted chain when verification is on', async () => {
  const result = await tlsCheck(-1, 60, { verifyCertificate: true })
  assert.equal(result.outcome, 'down')
  assert.equal(result.message, 'Certificate is self-signed')
})

test('tls against a plain port fails cleanly', async () => {
  const config = monitorConfig({ kind: 'tls', target: '127.0.0.1', port: site, timeoutMs: 1500 })
  assert.equal((await probe(config, local, 10)).outcome, 'down')
})

test('certificate boundaries', () => {
  const rules = { verifyCertificate: true, warnDays: 14 }
  const certificate = { startsAt: 0, expiresAt: 14 * dayMs + 1, trustError: null }
  assert.equal(judgeCertificate(certificate, rules, 1).outcome, 'ok')
  assert.equal(judgeCertificate(certificate, rules, 2).outcome, 'degraded')
  assert.equal(judgeCertificate(certificate, rules, 14 * dayMs + 1).outcome, 'down')
})

test('status ranges parse and reject malformed input', () => {
  assert.deepEqual(parseStatusRanges('200-299, 304'), [[200, 299], [304, 304]])
  assert.equal(matchesStatus('200-204,404', 404), true)
  assert.equal(matchesStatus('200-204,404', 205), false)
  for (const text of ['', '20', '200-', '299-200', '99', '600', '200,,201', 'ok']) {
    assert.throws(() => parseStatusRanges(text), text)
  }
})
