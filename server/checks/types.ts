import type { Outcome } from '../../shared/types.ts'

export interface CheckResult {
  outcome: Outcome
  latencyMs: number | null
  statusCode: number | null
  message: string
  certExpiresAt: number | null
}

export function failure(message: string): CheckResult {
  return { outcome: 'down', latencyMs: null, statusCode: null, message, certExpiresAt: null }
}
