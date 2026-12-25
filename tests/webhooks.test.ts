import assert from 'node:assert/strict'
import type { IncomingHttpHeaders } from 'node:http'
import { test } from 'node:test'
import { EventBus } from '../server/events.ts'
import { TargetPolicy } from '../server/policy.ts'
import { Database } from '../server/store/database.ts'
import { WebhookStore } from '../server/store/webhooks.ts'
import { Dispatcher, signBody, verifySignature } from '../server/webhooks.ts'
import { startHttp, waitFor } from './support/servers.ts'

interface Received {
  headers: IncomingHttpHeaders
  body: string
}

async function createReceiver(statusFor: (attempt: number) => number) {
  const received: Received[] = []
  const server = await startHttp((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString()))
    request.on('end', () => {
      received.push({ headers: request.headers, body })
      const status = statusFor(received.length)
      response.writeHead(status, status === 302 ? { location: '/elsewhere' } : {}).end()
    })
  })
  return { ...server, received, url: `http://127.0.0.1:${server.port}/hook` }
}

function createDispatcher(retryDelays: number[], networks = ['127.0.0.0/8']) {
  const store = new WebhookStore(new Database(':memory:'))
  const bus = new EventBus()
  const faults: unknown[] = []
  const policy = new TargetPolicy(networks)
  const onFault = (error: unknown) => faults.push(error)
  return { store, bus, faults, dispatcher: new Dispatcher({ store, policy, bus, onFault, retryDelays }) }
}

const body = '{"event":"ping"}'

test('a delivery is signed over the exact body', async () => {
  const receiver = await createReceiver(() => 204)
  const { store, dispatcher } = createDispatcher([])
  const hook = store.create('Ops', receiver.url, 'shared-secret', 0)
  const id = store.enqueue(hook, 'ping', body, 0)
  dispatcher.wake()
  await waitFor(() => store.deliveries(hook, 1)[0]?.state === 'delivered')
  const [message] = receiver.received
  assert.equal(message?.body, body)
  assert.equal(message?.headers['lumenboard-event'], 'ping')
  assert.equal(message?.headers['lumenboard-delivery'], String(id))
  const signature = String(message?.headers['lumenboard-signature'])
  const now = Math.floor(Date.now() / 1000)
  assert.equal(verifySignature('shared-secret', signature, body, now), true)
  assert.equal(verifySignature('other-secret', signature, body, now), false)
  assert.equal(verifySignature('shared-secret', signature, `${body} `, now), false)
  await dispatcher.stop()
  await receiver.close()
})

test('failed deliveries retry until one succeeds', async () => {
  const receiver = await createReceiver((attempt) => (attempt < 3 ? 500 : 200))
  const { store, dispatcher } = createDispatcher([20, 20, 20])
  const hook = store.create('Ops', receiver.url, 's', 0)
  store.enqueue(hook, 'ping', body, 0)
  dispatcher.wake()
  await waitFor(() => store.deliveries(hook, 1)[0]?.state === 'delivered')
  assert.equal(store.deliveries(hook, 1)[0]?.attempts, 3)
  assert.equal(new Set(receiver.received.map((entry) => entry.headers['lumenboard-delivery'])).size, 1)
  await dispatcher.stop()
  await receiver.close()
})

test('a delivery gives up after the last delay and can be sent again', async () => {
  const receiver = await createReceiver((attempt) => (attempt <= 3 ? 500 : 200))
  const { store, dispatcher } = createDispatcher([20, 20])
  const hook = store.create('Ops', receiver.url, 's', 0)
  const id = store.enqueue(hook, 'ping', body, 0)
  dispatcher.wake()
  await waitFor(() => store.deliveries(hook, 1)[0]?.state === 'failed')
  const failed = store.deliveries(hook, 1)[0]
  assert.equal(failed?.attempts, 3)
  assert.equal(failed?.lastError, 'Endpoint answered HTTP 500')
  store.requeue(id, Date.now())
  dispatcher.wake()
  await waitFor(() => store.deliveries(hook, 1)[0]?.state === 'delivered')
  await dispatcher.stop()
  await receiver.close()
})

test('redirects are not followed', async () => {
  const receiver = await createReceiver(() => 302)
  const { store, dispatcher } = createDispatcher([])
  const hook = store.create('Ops', receiver.url, 's', 0)
  store.enqueue(hook, 'ping', body, 0)
  dispatcher.wake()
  await waitFor(() => store.deliveries(hook, 1)[0]?.state === 'failed')
  assert.equal(receiver.received.length, 1)
  await dispatcher.stop()
  await receiver.close()
})

test('the target policy applies to webhooks', async () => {
  const receiver = await createReceiver(() => 200)
  const { store, dispatcher } = createDispatcher([], [])
  const hook = store.create('Ops', receiver.url, 's', 0)
  store.enqueue(hook, 'ping', body, 0)
  dispatcher.wake()
  await waitFor(() => store.deliveries(hook, 1)[0]?.state === 'failed')
  assert.match(store.deliveries(hook, 1)[0]?.lastError ?? '', /outside the networks/)
  assert.equal(receiver.received.length, 0)
  await dispatcher.stop()
  await receiver.close()
})

test('pending deliveries are picked up by a new dispatcher after a restart', async () => {
  const receiver = await createReceiver(() => 200)
  const store = new WebhookStore(new Database(':memory:'))
  const policy = new TargetPolicy(['127.0.0.0/8'])
  const hook = store.create('Ops', receiver.url, 's', 0)
  store.enqueue(hook, 'ping', body, 0)
  const second = new Dispatcher({ store, policy, bus: new EventBus(), onFault: (error) => assert.fail(String(error)) })
  second.wake()
  await waitFor(() => store.deliveries(hook, 1)[0]?.state === 'delivered')
  await second.stop()
  await receiver.close()
})

test('many deliveries drain with limited concurrency', async () => {
  const receiver = await createReceiver(() => 200)
  const { store, dispatcher } = createDispatcher([])
  const hook = store.create('Ops', receiver.url, 's', 0)
  for (let index = 0; index < 25; index += 1) store.enqueue(hook, 'ping', body, 0)
  dispatcher.wake()
  await waitFor(() => store.deliveries(hook, 50).every((delivery) => delivery.state === 'delivered'))
  assert.equal(receiver.received.length, 25)
  await dispatcher.stop()
  await receiver.close()
})

test('a storage fault pauses the queue instead of posting in a loop', async () => {
  const receiver = await createReceiver(() => 200)
  const { store, dispatcher, faults } = createDispatcher([])
  const hook = store.create('Ops', receiver.url, 's', 0)
  store.enqueue(hook, 'ping', body, 0)
  store.markDelivered = () => {
    throw new Error('disk full')
  }
  dispatcher.wake()
  await waitFor(() => faults.length === 1)
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(receiver.received.length, 1)
  await dispatcher.stop()
  await receiver.close()
})

test('signatures reject stale, future and malformed headers', () => {
  const header = signBody('s', 1000, body)
  assert.equal(verifySignature('s', header, body, 1300), true)
  assert.equal(verifySignature('s', header, body, 1301), false)
  assert.equal(verifySignature('s', header, body, 699), false)
  for (const bad of ['', 't=1', 'v1=ab', header.toUpperCase(), `${header}00`]) {
    assert.equal(verifySignature('s', bad, body, 1000), false)
  }
})
