export class HttpError extends Error {
  readonly status: number
  readonly fields: Record<string, string> | undefined
  readonly retryAfterSeconds: number | undefined

  constructor(
    status: number,
    message: string,
    details: { fields?: Record<string, string>; retryAfterSeconds?: number } = {},
  ) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.fields = details.fields
    this.retryAfterSeconds = details.retryAfterSeconds
  }
}

export class PolicyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PolicyError'
  }
}

const friendlyCodes: Record<string, string> = {
  ECONNREFUSED: 'Connection refused',
  ECONNRESET: 'Connection reset by the target',
  ENOTFOUND: 'Hostname not found',
  EAI_AGAIN: 'DNS lookup failed',
  ENODATA: 'Hostname has no address',
  EHOSTUNREACH: 'Host unreachable',
  ENETUNREACH: 'Network unreachable',
  ETIMEDOUT: 'Connection timed out',
  EPIPE: 'Connection closed by the target',
  CERT_HAS_EXPIRED: 'Certificate has expired',
  CERT_NOT_YET_VALID: 'Certificate is not valid yet',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'Certificate is self-signed',
  SELF_SIGNED_CERT_IN_CHAIN: 'Certificate chain has an untrusted root',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'Certificate chain is incomplete',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'Certificate issuer is not trusted',
  ERR_TLS_CERT_ALTNAME_INVALID: 'Certificate does not cover this hostname',
  EPROTO: 'TLS handshake failed',
}

function errorCode(error: unknown): string | null {
  if (error instanceof AggregateError && error.errors.length > 0) return errorCode(error.errors[0])
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') return error.code
  return null
}

export function describeCode(code: string): string {
  return friendlyCodes[code] ?? code
}

export function describeError(error: unknown): string {
  if (error instanceof PolicyError) return error.message
  if (error instanceof Error && error.name === 'TimeoutError') return error.message
  const code = errorCode(error)
  if (code) return friendlyCodes[code] ?? `Request failed (${code})`
  return error instanceof Error ? error.message : 'Unknown error'
}
