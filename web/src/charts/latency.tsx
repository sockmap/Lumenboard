import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { XIcon } from '@phosphor-icons/react'
import type { LatencyPoint, Range } from '../../../shared/types.ts'
import { linePath, niceScale, splitRuns, timeTicks } from '../lib/chart.ts'
import { formatDate, formatLatency, formatTime, formatWindow, plural } from '../lib/format.ts'
import { useWidth } from '../lib/hooks.ts'
import { ChartTooltip } from './tooltip.tsx'

const height = 240
const inset = { top: 12, right: 10, bottom: 44, left: 56 }
const failureLane = 20

const series = [
  { key: 'p95', name: '95th percentile', stroke: 'stroke-tail', fill: 'fill-tail', swatch: 'bg-tail' },
  { key: 'p50', name: 'Median', stroke: 'stroke-median', fill: 'fill-median', swatch: 'bg-median' },
] as const

function Legend({ hasFailures }: { hasFailures: boolean }) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-soft">
      {series.toReversed().map((item) => (
        <li key={item.key} className="flex items-center gap-2">
          <span aria-hidden="true" className={`h-0.5 w-4 rounded-full ${item.swatch}`} />
          {item.name}
        </li>
      ))}
      {hasFailures && (
        <li className="flex items-center gap-1.5">
          <XIcon weight="bold" className="size-3 text-bad" />
          Failed checks
        </li>
      )}
    </ul>
  )
}

function Readout({ point, width }: { point: LatencyPoint; width: number }) {
  return (
    <>
      {series.toReversed().map((item) => (
        <p key={item.key} className="flex items-center gap-2">
          <span aria-hidden="true" className={`h-0.5 w-3 rounded-full ${item.swatch}`} />
          <span className="font-semibold">{formatLatency(point[item.key])}</span>
          <span className="text-faint">{item.name}</span>
        </p>
      ))}
      <p className="text-faint">{formatWindow(point.start, width)}</p>
      <p className="text-soft">
        {plural(point.checks, 'check')}
        {point.failures > 0 && `, ${point.failures} failed`}
      </p>
    </>
  )
}

export function LatencyChart({ points, range }: { points: LatencyPoint[]; range: Range }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)
  const plotWidth = Math.max(1, width - inset.left - inset.right)
  const plotHeight = height - inset.top - inset.bottom
  const highest = Math.max(0, ...points.map((point) => point.p95 ?? 0))
  const scale = niceScale(highest)
  const x = (index: number) => inset.left + (index / Math.max(1, points.length - 1)) * plotWidth
  const y = (value: number) => inset.top + plotHeight * (1 - value / scale.max)
  const bucket = (points[1]?.start ?? 0) - (points[0]?.start ?? 0)
  const tickLabel = range === '1h' || range === '24h' ? formatTime : formatDate
  const ticks = timeTicks(points.length, Math.floor(plotWidth / 96))
  const shown = active === null ? undefined : points[active]
  const clamp = (index: number) => Math.min(Math.max(index, 0), points.length - 1)

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const offset = event.clientX - event.currentTarget.getBoundingClientRect().left - inset.left
    setActive(clamp(Math.round((offset / plotWidth) * (points.length - 1))))
  }

  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const change = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (event.key === 'Escape') setActive(null)
    if (change === undefined) return
    event.preventDefault()
    setActive((current) => clamp((current ?? points.length) + change))
  }

  return (
    <div className="grid gap-3">
      <Legend hasFailures={points.some((entry) => entry.failures > 0)} />
      <div
        ref={ref}
        role="img"
        tabIndex={0}
        aria-label={
          shown
            ? `${formatWindow(shown.start, bucket)}: median ${formatLatency(shown.p50)}, 95th percentile ${formatLatency(shown.p95)}, ${shown.failures} failed`
            : 'Response time over the selected period. Use the arrow keys to read values, or open the table.'
        }
        onPointerMove={point}
        onPointerLeave={() => setActive(null)}
        onKeyDown={step}
        onBlur={() => setActive(null)}
        className="relative rounded-control"
      >
        <svg width={width} height={height} aria-hidden="true" className="block">
          {scale.ticks.map((tick) => (
            <g key={tick}>
              <line x1={inset.left} x2={width - inset.right} y1={y(tick)} y2={y(tick)} className="stroke-line" />
              <text x={inset.left - 10} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-faint text-xs tabular-nums">
                {tick === 0 ? '0' : tick < 1 ? `${tick} ms` : formatLatency(tick)}
              </text>
            </g>
          ))}
          {ticks.map((index, position) => (
            <text
              key={index}
              x={x(index)}
              y={height - 6}
              textAnchor={position === 0 ? 'start' : position === ticks.length - 1 ? 'end' : 'middle'}
              className="fill-faint text-xs tabular-nums"
            >
              {tickLabel(points[index]?.start ?? 0)}
            </text>
          ))}
          {active !== null && (
            <line x1={x(active)} x2={x(active)} y1={inset.top} y2={inset.top + plotHeight} className="stroke-edge" />
          )}
          {series.map((item) =>
            splitRuns(points, item.key).map((run) => {
              const only = run.length === 1 ? run[0] : undefined
              return only ? (
                <circle key={only.index} cx={x(only.index)} cy={y(only.value)} r={3} className={item.fill} />
              ) : (
                <path
                  key={run[0]?.index}
                  d={linePath(run, x, y)}
                  fill="none"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  className={item.stroke}
                />
              )
            }),
          )}
          {points.map(
            (entry, index) =>
              entry.failures > 0 && (
                <path
                  key={entry.start}
                  d="M-3 -3L3 3M-3 3L3 -3"
                  transform={`translate(${x(index)} ${inset.top + plotHeight + failureLane / 2})`}
                  strokeWidth={2}
                  strokeLinecap="round"
                  className="stroke-bad"
                />
              ),
          )}
          {active !== null &&
            series.map((item) => {
              const value = points[active]?.[item.key] ?? null
              return (
                value !== null && (
                  <circle
                    key={item.key}
                    cx={x(active)}
                    cy={y(value)}
                    r={5}
                    strokeWidth={2}
                    className={`stroke-panel ${item.fill}`}
                  />
                )
              )
            })}
        </svg>
        {active !== null && shown && (
          <ChartTooltip x={x(active)} width={width}>
            <Readout point={shown} width={bucket} />
          </ChartTooltip>
        )}
      </div>
      <details className="group text-sm">
        <summary className="w-fit rounded-sm text-soft hover:text-ink">Show as a table</summary>
        <div className="mt-3 max-h-72 overflow-auto rounded-control border border-line">
          <table className="w-full text-left tabular-nums">
            <thead className="sticky top-0 bg-sunken text-soft">
              <tr>
                {['Period', 'Median', '95th', 'Checks', 'Failed'].map((heading) => (
                  <th key={heading} scope="col" className="px-3 py-2 font-medium">
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {points
                .filter((entry) => entry.checks > 0)
                .toReversed()
                .map((entry) => (
                  <tr key={entry.start} className="border-t border-line">
                    <td className="px-3 py-1.5">{formatWindow(entry.start, bucket)}</td>
                    <td className="px-3 py-1.5">{formatLatency(entry.p50)}</td>
                    <td className="px-3 py-1.5">{formatLatency(entry.p95)}</td>
                    <td className="px-3 py-1.5">{entry.checks}</td>
                    <td className="px-3 py-1.5">{entry.failures}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
