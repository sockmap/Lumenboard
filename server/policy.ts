import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { PolicyError } from './errors.ts'

export type AddressClass = 'public' | 'restricted' | 'forbidden'

export interface ResolvedAddress {
  address: string
  family: 4 | 6
}

export type Resolver = (host: string) => Promise<ResolvedAddress[]>

const forbiddenRanges = [
  '0.0.0.0/8',
  '169.254.0.0/16',
  '168.63.129.16/32',
  '100.100.100.200/32',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
  '::/128',
  'fe80::/10',
  'fec0::/10',
  'ff00::/8',
  'fd00:ec2::/32',
  '2001::/32',
  '2001:db8::/32',
  '64:ff9b:1::/48',
]

const restrictedRanges = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '198.18.0.0/15',
  '::1/128',
  'fc00::/7',
]

function familyName(address: string): 'ipv4' | 'ipv6' {
  return isIP(address) === 6 ? 'ipv6' : 'ipv4'
}

export function parseNetworks(ranges: readonly string[]): BlockList {
  const list = new BlockList()
  for (const range of ranges) {
    const [base = '', prefixText = '', extra] = range.split('/')
    const version = isIP(base)
    const prefix = Number(prefixText)
    const limit = version === 6 ? 128 : 32
    const valid = version !== 0 && extra === undefined && /^\d{1,3}$/.test(prefixText) && prefix <= limit
    if (!valid) throw new Error(`"${range}" is not a valid network range such as 10.0.0.0/8`)
    list.addSubnet(base, prefix, familyName(base))
  }
  return list
}

const forbidden = parseNetworks(forbiddenRanges)
const restricted = parseNetworks(restrictedRanges)

function ipv6Groups(address: string): number[] {
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1)
  const [head = '', tail] = canonical.split('::')
  const left = head === '' ? [] : head.split(':')
  const right = tail === undefined || tail === '' ? [] : tail.split(':')
  const missing = tail === undefined ? 0 : 8 - left.length - right.length
  return [...left, ...Array<string>(missing).fill('0'), ...right].map((group) => parseInt(group, 16))
}

function ipv4FromGroups(high: number, low: number): string {
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

function embeddedIpv4(address: string): string | null {
  const groups = ipv6Groups(address)
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = groups
  const leadingZero = a === 0 && b === 0 && c === 0 && d === 0
  if (leadingZero && e === 0 && f === 0xffff) return ipv4FromGroups(g, h)
  if (leadingZero && e === 0xffff && f === 0) return ipv4FromGroups(g, h)
  if (leadingZero && e === 0 && f === 0 && (g !== 0 || h > 1)) return ipv4FromGroups(g, h)
  if (a === 0x64 && b === 0xff9b && c === 0 && d === 0 && e === 0 && f === 0) return ipv4FromGroups(g, h)
  if (a === 0x2002) return ipv4FromGroups(b, c)
  return null
}

function effectiveAddress(address: string): string {
  const bare = address.split('%')[0] ?? address
  return isIP(bare) === 6 ? (embeddedIpv4(bare) ?? bare) : bare
}

export function classifyAddress(address: string): AddressClass {
  const effective = effectiveAddress(address)
  if (isIP(effective) === 0) return 'forbidden'
  const family = familyName(effective)
  if (forbidden.check(effective, family)) return 'forbidden'
  if (restricted.check(effective, family)) return 'restricted'
  return 'public'
}

export function canonicalHost(input: string): string {
  const trimmed = input.trim()
  const wrapped = isIP(trimmed) === 6 ? `[${trimmed}]` : trimmed
  if (wrapped === '' || /[\s/\\?#@%]/.test(wrapped)) throw new Error('Enter a hostname or IP address')
  let parsed: URL
  try {
    parsed = new URL(`http://${wrapped}`)
  } catch {
    throw new Error('Enter a hostname or IP address')
  }
  if (parsed.port !== '' || /:\d*$/.test(wrapped)) throw new Error('Put the port in its own field')
  return stripBrackets(parsed.hostname)
}

export function stripBrackets(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

async function systemResolver(host: string): Promise<ResolvedAddress[]> {
  const records = await lookup(host, { all: true })
  return records.map((record) => ({ address: record.address, family: record.family === 6 ? 6 : 4 }))
}

export class TargetPolicy {
  readonly allowedNetworks: readonly string[]
  readonly #allowed: BlockList
  readonly #resolve: Resolver

  constructor(allowedNetworks: readonly string[], resolve: Resolver = systemResolver) {
    this.allowedNetworks = allowedNetworks
    this.#allowed = parseNetworks(allowedNetworks)
    this.#resolve = resolve
  }

  assertAddress(address: string, host = address): void {
    const kind = classifyAddress(address)
    if (kind === 'public') return
    const shown = host === address ? address : `${host} (${address})`
    if (kind === 'forbidden') {
      throw new PolicyError(`${shown} is in a reserved range that Lumenboard never contacts`)
    }
    const effective = effectiveAddress(address)
    if (!this.#allowed.check(effective, familyName(effective))) {
      throw new PolicyError(`${shown} is a private address outside the networks this server allows`)
    }
  }

  async resolve(host: string): Promise<ResolvedAddress[]> {
    const version = isIP(host)
    const addresses =
      version === 0 ? await this.#resolve(host) : [{ address: host, family: version === 6 ? 6 : 4 } as const]
    if (addresses.length === 0) throw new PolicyError(`${host} has no address`)
    for (const { address } of addresses) this.assertAddress(address, host)
    return addresses
  }
}
