import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadConfig } from '../server/config.ts'
import { HttpError } from '../server/errors.ts'
import { resolveAsset } from '../server/http/static.ts'
import { readCredentials, readMonitorConfig, readNote, readWebhook } from '../server/validation.ts'

function fieldsOf(work: () => unknown): Record<string, string> {
  try {
    work()
  } catch (error) {
    assert.ok(error instanceof HttpError)
    return error.fields ?? { body: error.message }
  }
  return {}
}

test('a short monitor request gets sensible defaults', () => {
  const config = readMonitorConfig({ name: ' Home ', target: 'https://Example.com' })
  assert.equal(config.name, 'Home')
  assert.equal(config.target, 'https://example.com/')
  assert.equal(config.intervalSeconds, 60)
  assert.equal(config.expectedStatus, '200-299')
  assert.equal(config.isPublic, false)
})

test('every bad field is reported at once', () => {
  const fields = fieldsOf(() =>
    readMonitorConfig({ name: '', target: 'ftp://x', intervalSeconds: 1, retries: 1.5, isPublic: 'yes', expectedStatus: '9' }),
  )
  assert.deepEqual(Object.keys(fields).sort(), ['expectedStatus', 'intervalSeconds', 'isPublic', 'name', 'retries', 'target'])
})

test('malformed bodies and wrong types are rejected', () => {
  for (const body of [null, [], 'text', 7, undefined]) assert.ok(fieldsOf(() => readMonitorConfig(body))['body'])
  assert.ok(fieldsOf(() => readMonitorConfig({ name: 5, target: {} }))['name'])
  assert.ok(fieldsOf(() => readMonitorConfig({ name: 'a\u0000b', target: 'http://a.example' }))['name'])
  assert.ok(fieldsOf(() => readMonitorConfig({ name: 'a', target: 'http://a.example', kind: 'icmp' }))['kind'])
  assert.ok(fieldsOf(() => readMonitorConfig({ name: 'a', target: 'http://a.example', timeoutMs: '5' }))['timeoutMs'])
})

test('addresses with credentials are refused', () => {
  assert.match(fieldsOf(() => readWebhook({ name: 'a', url: 'https://user:pass@a.example/' }))['url'] ?? '', /username/)
})

test('tcp and tls take a host and a port', () => {
  const config = readMonitorConfig({ name: 'db', kind: 'tcp', target: 'DB.example', port: 5432 })
  assert.deepEqual([config.target, config.port], ['db.example', 5432])
  assert.ok(fieldsOf(() => readMonitorConfig({ name: 'db', kind: 'tcp', target: 'db', port: 0 }))['port'])
  assert.ok(fieldsOf(() => readMonitorConfig({ name: 'db', kind: 'tls', target: 'https://db', port: 443 }))['target'])
})

test('a HEAD request cannot look for text', () => {
  const body = { name: 'a', target: 'http://a.example', method: 'HEAD', keyword: 'x' }
  assert.ok(fieldsOf(() => readMonitorConfig(body))['keyword'])
})

test('passwords keep their spaces and need length', () => {
  assert.equal(readCredentials({ username: 'a', password: '  spaced password  ' }, 12).password, '  spaced password  ')
  assert.ok(fieldsOf(() => readCredentials({ username: 'a', password: 'short' }, 12))['password'])
  assert.ok(fieldsOf(() => readNote({ message: '   ' }))['message'])
})

test('configuration defaults to loopback only', () => {
  const config = loadConfig({}, 'web')
  assert.equal(config.host, '127.0.0.1')
  assert.equal(config.port, 41700)
  assert.deepEqual(config.allowedNetworks, [])
  assert.equal(config.setupCode, null)
  assert.equal(config.secureCookies, false)
})

test('leaving loopback requires an origin and a setup code', () => {
  assert.throws(() => loadConfig({ LUMENBOARD_HOST: '0.0.0.0' }, 'web'), /LUMENBOARD_ORIGIN/)
  const config = loadConfig({ LUMENBOARD_HOST: '0.0.0.0', LUMENBOARD_ORIGIN: 'https://board.example/path' }, 'web')
  assert.ok(config.origins.includes('https://board.example'))
  assert.equal(config.secureCookies, true)
  assert.match(config.setupCode ?? '', /^[0-9a-f]{12}$/)
})

test('bad configuration is explained', () => {
  const cases = {
    LUMENBOARD_PORT: '70000',
    LUMENBOARD_ORIGIN: 'board.example',
    LUMENBOARD_ALLOW_NETWORKS: '10.0.0.0',
    LUMENBOARD_RETENTION_DAYS: 'x',
    LUMENBOARD_WEBHOOK_RETRY_MS: '5,soon',
  }
  for (const [name, value] of Object.entries(cases)) assert.throws(() => loadConfig({ [name]: value }, 'web'), Error, name)
})

test('static paths cannot leave the web root', () => {
  const root = process.cwd()
  assert.ok(resolveAsset(root, '/assets/app.js')?.startsWith(root))
  for (const path of ['/../secret', '/%2e%2e/secret', '/..%5csecret', '/a%00b', '/%zz', '/C:/Windows', '/']) {
    assert.equal(resolveAsset(root, path), null, path)
  }
})
