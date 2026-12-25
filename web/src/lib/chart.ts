import type { LatencyPoint } from '../../../shared/types.ts'

export interface Scale {
  max: number
  ticks: number[]
}

export function niceScale(highest: number, wanted = 4): Scale {
  const top = highest > 0 ? highest : 1
  const rough = top / wanted
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor * magnitude >= rough) ?? 10) * magnitude
  const count = Math.ceil(top / step - 1e-9)
  const ticks = Array.from({ length: count + 1 }, (_, index) => Number((index * step).toPrecision(6)))
  return { max: ticks.at(-1) ?? step, ticks }
}

export interface PlotPoint {
  index: number
  value: number
}

export function splitRuns(points: LatencyPoint[], key: 'p50' | 'p95'): PlotPoint[][] {
  const runs: PlotPoint[][] = []
  let current: PlotPoint[] = []
  points.forEach((point, index) => {
    const value = point[key]
    if (value !== null) {
      current.push({ index, value })
      return
    }
    if (current.length > 0) runs.push(current)
    current = []
  })
  if (current.length > 0) runs.push(current)
  return runs
}

export function linePath(run: PlotPoint[], x: (index: number) => number, y: (value: number) => number): string {
  return run
    .map((point, position) => `${position === 0 ? 'M' : 'L'}${x(point.index).toFixed(1)} ${y(point.value).toFixed(1)}`)
    .join('')
}

export function timeTicks(count: number, slots: number): number[] {
  if (count <= 1) return [0]
  const last = count - 1
  const step = Math.ceil(last / Math.max(1, slots - 1))
  const total = Math.floor(last / step) + 1
  return Array.from({ length: total }, (_, index) => last - (total - 1 - index) * step)
}
