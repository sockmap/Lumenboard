import net from 'node:net'
import type { MonitorConfig } from '../../shared/types.ts'
import type { TargetPolicy } from '../policy.ts'
import { resolvePinned } from './connect.ts'
import type { CheckResult } from './types.ts'

export async function checkTcp(config: MonitorConfig, policy: TargetPolicy, signal: AbortSignal): Promise<CheckResult> {
  const startedAt = performance.now()
  const lookup = await resolvePinned(policy, config.target, signal)
  await new Promise<void>((resolve, reject) => {
    const socket = net.connect({ host: config.target, port: config.port, lookup, signal })
    socket.once('error', reject)
    socket.once('connect', () => {
      resolve()
      socket.destroy()
    })
  })
  const latencyMs = Math.round((performance.now() - startedAt) * 10) / 10
  const slow = config.slowMs > 0 && latencyMs > config.slowMs
  return {
    outcome: slow ? 'degraded' : 'ok',
    latencyMs,
    statusCode: null,
    message: slow ? `Connected in ${Math.round(latencyMs)} ms, limit ${config.slowMs} ms` : 'Port is open',
    certExpiresAt: null,
  }
}
