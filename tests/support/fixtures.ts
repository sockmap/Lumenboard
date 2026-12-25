import type { MonitorConfig, Outcome } from '../../shared/types.ts'
import type { ProbeReport } from '../../server/checks/index.ts'

export function monitorConfig(overrides: Partial<MonitorConfig> = {}): MonitorConfig {
  return {
    name: 'Service',
    kind: 'http',
    target: 'http://127.0.0.1/',
    port: 0,
    method: 'GET',
    expectedStatus: '200-299',
    keyword: '',
    followRedirects: true,
    verifyCertificate: true,
    warnDays: 14,
    slowMs: 0,
    intervalSeconds: 60,
    timeoutMs: 2_000,
    retries: 0,
    failureThreshold: 2,
    recoveryThreshold: 2,
    isPublic: true,
    ...overrides,
  }
}

export function report(outcome: Outcome, overrides: Partial<ProbeReport> = {}): ProbeReport {
  return {
    outcome,
    latencyMs: outcome === 'down' ? null : 20,
    statusCode: null,
    message: `result ${outcome}`,
    certExpiresAt: null,
    attempts: 1,
    ...overrides,
  }
}
