import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Accounts, hashPassword, verifyPassword } from '../server/auth.ts'
import { AccountStore } from '../server/store/accounts.ts'
import { Database } from '../server/store/database.ts'
import { LoginThrottle } from '../server/throttle.ts'

const dayMs = 86_400_000

test('passwords verify only against their own hash', async () => {
  const stored = await hashPassword('correct horse battery')
  assert.match(stored, /^scrypt\$65536\$8\$2\$/)
  assert.equal(stored.includes('correct'), false)
  assert.notEqual(stored, await hashPassword('correct horse battery'))
  assert.equal(await verifyPassword('correct horse battery', stored), true)
  assert.equal(await verifyPassword('correct horse batterY', stored), false)
  assert.equal(await verifyPassword('anything', 'plain$text'), false)
})

test('the same password typed with composed or combining accents matches', async () => {
  assert.equal(await verifyPassword('cafe\u0301-au-lait', await hashPassword('caf\u00e9-au-lait')), true)
})

test('only one account can ever be created', async () => {
  const accounts = new Accounts(new AccountStore(new Database(':memory:')))
  const attempts = await Promise.allSettled([
    accounts.setup('first', 'long enough password', 0),
    accounts.setup('second', 'long enough password', 0),
  ])
  assert.deepEqual(attempts.map((attempt) => attempt.status).sort(), ['fulfilled', 'rejected'])
  assert.equal(accounts.setupRequired, false)
})

test('credentials need the right name and password', async () => {
  const accounts = new Accounts(new AccountStore(new Database(':memory:')))
  await accounts.setup('Keeper', 'long enough password', 0)
  assert.equal(await accounts.checkCredentials('keeper', 'long enough password'), true)
  assert.equal(await accounts.checkCredentials('keeper', 'wrong'), false)
  assert.equal(await accounts.checkCredentials('nobody', 'long enough password'), false)
})

test('sessions expire when idle, when old and when ended', () => {
  const store = new AccountStore(new Database(':memory:'))
  const accounts = new Accounts(store)
  const { token, session } = accounts.startSession(0)
  assert.equal(accounts.findSession(token, dayMs)?.csrfToken, session.csrfToken)
  assert.equal(accounts.findSession('forged', dayMs), null)
  assert.equal(accounts.findSession(token, 9 * dayMs), null)
  assert.equal(accounts.isActive(session), false)

  const active = accounts.startSession(0)
  for (let day = 5; day <= 30; day += 5) assert.ok(accounts.findSession(active.token, day * dayMs))
  assert.equal(accounts.findSession(active.token, 30 * dayMs + 1), null)

  const ended = accounts.startSession(0)
  accounts.endSession(ended.session)
  assert.equal(accounts.findSession(ended.token, 1), null)
})

test('a password change signs out every other session', async () => {
  const accounts = new Accounts(new AccountStore(new Database(':memory:')))
  await accounts.setup('keeper', 'long enough password', 0)
  const here = accounts.startSession(0)
  const elsewhere = accounts.startSession(0)
  await accounts.changePassword('an even longer password', here.session.tokenHash)
  assert.ok(accounts.findSession(here.token, 1))
  assert.equal(accounts.findSession(elsewhere.token, 1), null)
  assert.equal(await accounts.checkCredentials('keeper', 'an even longer password'), true)
})

test('throttling starts at the fifth failure and doubles up to a ceiling', () => {
  const throttle = new LoginThrottle()
  const keys = ['ip:1', 'account']
  for (let count = 0; count < 4; count += 1) throttle.recordFailure(keys, 0)
  assert.equal(throttle.waitMs(keys, 0), 0)
  throttle.recordFailure(keys, 0)
  assert.equal(throttle.waitMs(keys, 0), 30_000)
  assert.equal(throttle.waitMs(keys, 30_000), 0)
  throttle.recordFailure(keys, 30_000)
  assert.equal(throttle.waitMs(keys, 30_000), 60_000)
  for (let count = 0; count < 20; count += 1) throttle.recordFailure(keys, 100_000)
  assert.equal(throttle.waitMs(keys, 100_000), 15 * 60_000)
  throttle.recordSuccess(keys)
  assert.equal(throttle.waitMs(keys, 100_000), 0)
})

test('throttling forgets old failures and keeps a bounded table', () => {
  const throttle = new LoginThrottle({ maxEntries: 3 })
  for (let count = 0; count < 5; count += 1) throttle.recordFailure(['a'], 0)
  throttle.recordFailure(['a'], 2 * 60 * 60_000)
  assert.equal(throttle.waitMs(['a'], 2 * 60 * 60_000), 0)
  for (let count = 0; count < 5; count += 1) throttle.recordFailure(['old'], 0)
  for (const key of ['b', 'c', 'd']) throttle.recordFailure([key], 0)
  assert.equal(throttle.waitMs(['old'], 0), 0)
})
