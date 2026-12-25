import { isIP } from 'node:net'
import tls from 'node:tls'
import type { MonitorConfig } from '../../shared/types.ts'
import { describeCode } from '../errors.ts'
import type { TargetPolicy } from '../policy.ts'
import { resolvePinned } from './connect.ts'
import type { CheckResult } from './types.ts'

const dayMs = 86_400_000

export interface Certificate {
  expiresAt: number
  startsAt: number
  trustError: string | null
}

export function judgeCertificate(
  certificate: Certificate,
  config: Pick<MonitorConfig, 'verifyCertificate' | 'warnDays'>,
  now: number,
): Pick<CheckResult, 'outcome' | 'message'> {
  const days = Math.floor((certificate.expiresAt - now) / dayMs)
  if (certificate.expiresAt <= now) return { outcome: 'down', message: 'Certificate has expired' }
  if (certificate.startsAt > now) return { outcome: 'down', message: 'Certificate is not valid yet' }
  if (config.verifyCertificate && certificate.trustError) {
    return { outcome: 'down', message: certificate.trustError }
  }
  const remaining = `Certificate expires in ${days} ${days === 1 ? 'day' : 'days'}`
  return { outcome: days < config.warnDays ? 'degraded' : 'ok', message: remaining }
}

function trustError(socket: tls.TLSSocket): string | null {
  if (socket.authorized) return null
  const reason = socket.authorizationError as unknown
  const code = reason instanceof Error && 'code' in reason ? String(reason.code) : String(reason)
  return describeCode(code)
}

function readCertificate(socket: tls.TLSSocket): Certificate {
  const peer = socket.getPeerCertificate()
  const expiresAt = Date.parse(peer.valid_to)
  if (Number.isNaN(expiresAt)) throw new Error('Target did not present a certificate')
  return { expiresAt, startsAt: Date.parse(peer.valid_from), trustError: trustError(socket) }
}

export async function checkTls(config: MonitorConfig, policy: TargetPolicy, signal: AbortSignal): Promise<CheckResult> {
  const startedAt = performance.now()
  const lookup = await resolvePinned(policy, config.target, signal)
  const certificate = await new Promise<Certificate>((resolve, reject) => {
    const socket = tls.connect({
      host: config.target,
      port: config.port,
      lookup,
      rejectUnauthorized: false,
      ...(isIP(config.target) === 0 ? { servername: config.target } : {}),
    })
    const abort = () => socket.destroy(signal.reason as Error)
    signal.addEventListener('abort', abort, { once: true })
    socket.once('close', () => {
      signal.removeEventListener('abort', abort)
      reject(new Error('Connection closed during the TLS handshake'))
    })
    socket.once('error', reject)
    socket.once('secureConnect', () => {
      try {
        resolve(readCertificate(socket))
      } catch (error) {
        reject(error)
      }
      socket.destroy()
    })
  })
  const latencyMs = Math.round((performance.now() - startedAt) * 10) / 10
  return {
    ...judgeCertificate(certificate, config, Date.now()),
    latencyMs,
    statusCode: null,
    certExpiresAt: certificate.expiresAt,
  }
}
