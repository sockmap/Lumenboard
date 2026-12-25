import { setTimeout as sleep } from 'node:timers/promises'
import type { MonitorConfig } from '../../shared/types.ts'
import { describeError } from '../errors.ts'
import type { TargetPolicy } from '../policy.ts'
import { withDeadline } from './connect.ts'
import { checkHttp } from './http.ts'
import { checkTcp } from './tcp.ts'
import { checkTls } from './tls.ts'
import { failure, type CheckResult } from './types.ts'

const probes = { http: checkHttp, tcp: checkTcp, tls: checkTls }

export interface ProbeReport extends CheckResult {
  attempts: number
}

async function attempt(config: MonitorConfig, policy: TargetPolicy): Promise<CheckResult> {
  try {
    return await withDeadline(config.timeoutMs, (signal) => probes[config.kind](config, policy, signal))
  } catch (error) {
    return failure(describeError(error))
  }
}

export async function probe(config: MonitorConfig, policy: TargetPolicy, retryDelayMs: number): Promise<ProbeReport> {
  let result = await attempt(config, policy)
  let attempts = 1
  while (result.outcome === 'down' && attempts <= config.retries) {
    await sleep(retryDelayMs)
    result = await attempt(config, policy)
    attempts += 1
  }
  return { ...result, attempts }
}
