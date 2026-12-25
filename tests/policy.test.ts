import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canonicalHost, classifyAddress, parseNetworks, TargetPolicy } from '../server/policy.ts'

const expected = {
  public: ['1.1.1.1', '93.184.215.14', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808'],
  restricted: [
    '127.0.0.1',
    '127.9.9.9',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '100.64.0.1',
    '::1',
    'fd12::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::127.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
  ],
  forbidden: [
    '0.0.0.0',
    '169.254.169.254',
    '168.63.129.16',
    '100.100.100.200',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
    'fd00:ec2::254',
    '::ffff:169.254.169.254',
    '64:ff9b::a9fe:a9fe',
    '2002:a9fe:a9fe::',
    'not-an-address',
  ],
} as const

for (const [kind, addresses] of Object.entries(expected)) {
  test(`addresses classified as ${kind}`, () => {
    for (const address of addresses) assert.equal(classifyAddress(address), kind, address)
  })
}

test('private addresses need an allowed network', () => {
  const closed = new TargetPolicy([])
  const open = new TargetPolicy(['10.0.0.0/8', 'fd12::/16'])
  assert.throws(() => closed.assertAddress('10.0.0.1'), /outside the networks/)
  assert.throws(() => open.assertAddress('192.168.0.1'), /outside the networks/)
  open.assertAddress('10.0.0.1')
  open.assertAddress('::ffff:10.0.0.1')
  open.assertAddress('fd12::9')
})

test('metadata and reserved ranges stay blocked even when everything is allowed', () => {
  const policy = new TargetPolicy(['0.0.0.0/0', '::/0'])
  for (const address of ['169.254.169.254', '::ffff:169.254.169.254', 'fd00:ec2::254', '0.0.0.0']) {
    assert.throws(() => policy.assertAddress(address), /never contacts/, address)
  }
  policy.assertAddress('127.0.0.1')
})

test('a name is refused when any of its addresses is private', async () => {
  const policy = new TargetPolicy([], async () => [
    { address: '1.1.1.1', family: 4 },
    { address: '127.0.0.1', family: 4 },
  ])
  await assert.rejects(policy.resolve('mixed.example'), /mixed\.example \(127\.0\.0\.1\)/)
})

test('a name that changes its answer is checked on every use', async () => {
  const answers = ['1.1.1.1', '10.0.0.5']
  const policy = new TargetPolicy([], async () => [{ address: answers.shift() ?? '', family: 4 }])
  await policy.resolve('rebind.example')
  await assert.rejects(policy.resolve('rebind.example'), /private address/)
})

test('a name without addresses is refused', async () => {
  await assert.rejects(new TargetPolicy([], async () => []).resolve('empty.example'), /no address/)
})

test('hosts are canonicalised so odd spellings of an address cannot slip through', () => {
  assert.equal(canonicalHost('0x7f.1'), '127.0.0.1')
  assert.equal(canonicalHost('2130706433'), '127.0.0.1')
  assert.equal(canonicalHost('EXAMPLE.com'), 'example.com')
  assert.equal(canonicalHost('::1'), '::1')
  assert.equal(canonicalHost('[::1]'), '::1')
})

test('hosts with extra parts are rejected', () => {
  for (const input of ['', 'http://a.example', 'a.example/x', 'user@a.example', 'a b', 'fe80::1%1', 'a?b', '1.2.3.999']) {
    assert.throws(() => canonicalHost(input), /hostname or IP/, input)
  }
  assert.throws(() => canonicalHost('a.example:80'), /own field/)
})

test('network ranges are validated', () => {
  for (const range of ['10.0.0.0', '10.0.0.0/33', '10.0.0.0/-1', 'x/8', '::/129', '10.0.0.0/8/8', '10.0.0.0/']) {
    assert.throws(() => parseNetworks([range]), /not a valid network/, range)
  }
})
