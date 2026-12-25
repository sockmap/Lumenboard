import type { MonitorConfig } from '../shared/types.ts'
import type { ProbeReport } from './checks/index.ts'
import type { MonitorRecord } from './store/monitors.ts'

interface Slot {
  config: MonitorConfig
  timer: NodeJS.Timeout | undefined
  running: Promise<void> | null
}

export interface SchedulerOptions {
  probe: (config: MonitorConfig) => Promise<ProbeReport>
  apply: (monitorId: number, report: ProbeReport) => void
  onFault: (error: unknown) => void
  maxConcurrent: number
  spreadMs: number
}

export class Scheduler {
  readonly #options: SchedulerOptions
  readonly #slots = new Map<number, Slot>()
  readonly #waiting: (() => void)[] = []
  #active = 0
  #stopped = false

  constructor(options: SchedulerOptions) {
    this.#options = options
  }

  start(monitors: MonitorRecord[]): void {
    const running = monitors.filter((monitor) => !monitor.paused)
    running.forEach((monitor, index) => {
      const delay = Math.floor((this.#options.spreadMs * index) / running.length)
      this.#schedule(monitor.id, this.#replace(monitor.id, monitor.config), delay)
    })
  }

  set(monitorId: number, config: MonitorConfig): void {
    this.#schedule(monitorId, this.#replace(monitorId, config), 0)
  }

  remove(monitorId: number): void {
    clearTimeout(this.#slots.get(monitorId)?.timer)
    this.#slots.delete(monitorId)
  }

  async checkNow(monitorId: number): Promise<boolean> {
    const slot = this.#slots.get(monitorId)
    if (!slot) return false
    await this.#run(monitorId, slot)
    return true
  }

  stop(): void {
    this.#stopped = true
    for (const slot of this.#slots.values()) clearTimeout(slot.timer)
    this.#slots.clear()
    for (const release of this.#waiting.splice(0)) release()
  }

  #replace(monitorId: number, config: MonitorConfig): Slot {
    this.remove(monitorId)
    const slot: Slot = { config, timer: undefined, running: null }
    this.#slots.set(monitorId, slot)
    return slot
  }

  #isCurrent(monitorId: number, slot: Slot): boolean {
    return !this.#stopped && this.#slots.get(monitorId) === slot
  }

  #schedule(monitorId: number, slot: Slot, delay: number): void {
    clearTimeout(slot.timer)
    if (this.#isCurrent(monitorId, slot)) slot.timer = setTimeout(() => void this.#run(monitorId, slot), delay)
  }

  #run(monitorId: number, slot: Slot): Promise<void> {
    slot.running ??= this.#execute(monitorId, slot).finally(() => {
      slot.running = null
    })
    return slot.running
  }

  async #execute(monitorId: number, slot: Slot): Promise<void> {
    clearTimeout(slot.timer)
    await this.#acquire()
    const startedAt = Date.now()
    try {
      if (!this.#isCurrent(monitorId, slot)) return
      const report = await this.#options.probe(slot.config)
      if (this.#isCurrent(monitorId, slot)) this.#options.apply(monitorId, report)
    } catch (error) {
      this.#options.onFault(error)
    } finally {
      this.#release()
      const elapsed = Date.now() - startedAt
      this.#schedule(monitorId, slot, Math.max(0, slot.config.intervalSeconds * 1000 - elapsed))
    }
  }

  async #acquire(): Promise<void> {
    if (this.#active >= this.#options.maxConcurrent && !this.#stopped) {
      await new Promise<void>((resolve) => this.#waiting.push(resolve))
      return
    }
    this.#active += 1
  }

  #release(): void {
    const next = this.#waiting.shift()
    if (next) next()
    else this.#active -= 1
  }
}
