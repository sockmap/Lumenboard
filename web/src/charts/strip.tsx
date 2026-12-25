import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { DayCell, StripCell } from '../../../shared/types.ts'
import { formatDay, formatUptime, formatWindow, plural } from '../lib/format.ts'
import { cx } from '../ui/cx.ts'
import { ChartTooltip } from './tooltip.tsx'

export interface Lamp {
  title: string
  ok: number
  degraded: number
  down: number
}

export function lampsFromStrip(strip: StripCell[]): Lamp[] {
  const width = (strip[1]?.start ?? 0) - (strip[0]?.start ?? 0)
  return strip.map((cell) => ({ ...cell, title: formatWindow(cell.start, width) }))
}

export function lampsFromDays(days: DayCell[]): Lamp[] {
  return days.map((day) => ({ ...day, title: `${formatDay(day.day)} (UTC)` }))
}

const total = (lamp: Lamp) => lamp.ok + lamp.degraded + lamp.down

function lampLook(lamp: Lamp): string {
  if (lamp.down > 0) return 'h-full bg-bad'
  if (lamp.degraded > 0) return 'h-3/4 bg-warn'
  if (lamp.ok > 0) return 'h-1/2 bg-ok'
  return 'h-1 bg-socket'
}

function describe(lamps: Lamp[]): string {
  const checked = lamps.filter((lamp) => total(lamp) > 0)
  const failing = checked.filter((lamp) => lamp.down > 0).length
  const degraded = checked.filter((lamp) => lamp.down === 0 && lamp.degraded > 0).length
  if (checked.length === 0) return 'No checks in this period'
  return `${plural(checked.length, 'interval')} with checks, ${failing} with failures, ${degraded} degraded`
}

function LampReadout({ lamp }: { lamp: Lamp }) {
  const checks = total(lamp)
  return (
    <>
      <p className="font-semibold">{checks === 0 ? 'No checks' : `${formatUptime((lamp.ok + lamp.degraded) / checks)} up`}</p>
      <p className="text-faint">{lamp.title}</p>
      {checks > 0 && (
        <p className="text-soft">
          {plural(checks, 'check')}
          {lamp.down > 0 && `, ${lamp.down} failed`}
          {lamp.degraded > 0 && `, ${lamp.degraded} degraded`}
        </p>
      )}
    </>
  )
}

interface LampStripProps {
  lamps: Lamp[]
  label: string
  focusable?: boolean
  className?: string
}

export function LampStrip({ lamps, label, focusable = false, className }: LampStripProps) {
  const [active, setActive] = useState<{ index: number; width: number } | null>(null)
  const lamp = active ? lamps[active.index] : undefined

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const index = Math.floor(((event.clientX - box.left) / box.width) * lamps.length)
    setActive({ index: Math.min(Math.max(index, 0), lamps.length - 1), width: box.width })
  }

  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const change = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (event.key === 'Escape') setActive(null)
    if (change === undefined) return
    event.preventDefault()
    const from = active?.index ?? lamps.length
    setActive({
      index: Math.min(Math.max(from + change, 0), lamps.length - 1),
      width: event.currentTarget.clientWidth,
    })
  }

  return (
    <div
      role="img"
      aria-label={`${label}. ${lamp && focusable ? `${lamp.title}: ${plural(total(lamp), 'check')}, ${lamp.down} failed` : describe(lamps)}`}
      tabIndex={focusable ? 0 : undefined}
      onPointerMove={point}
      onPointerLeave={() => setActive(null)}
      onKeyDown={focusable ? step : undefined}
      onBlur={() => setActive(null)}
      className={cx('relative flex h-8 items-end border-b border-line', className)}
    >
      {lamps.map((cell, index) => (
        <span key={index} className="flex h-full min-w-0 flex-1 items-end justify-center px-px">
          <span
            className={cx(
              'w-full max-w-2.5 rounded-t-full transition-[height,background-color,filter] duration-300',
              lampLook(cell),
              active?.index === index && 'brightness-125',
            )}
          />
        </span>
      ))}
      {active && lamp && (
        <ChartTooltip x={((active.index + 0.5) / lamps.length) * active.width} width={active.width}>
          <LampReadout lamp={lamp} />
        </ChartTooltip>
      )}
    </div>
  )
}

export function LampLegend() {
  const items = [
    { label: 'Lit, healthy', look: 'h-2 bg-ok' },
    { label: 'Dimmed, degraded', look: 'h-3 bg-warn' },
    { label: 'Failed checks', look: 'h-4 bg-bad' },
    { label: 'No checks', look: 'h-1 bg-socket' },
  ]
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-faint">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="flex h-4 items-end">
            <span className={cx('w-2 rounded-t-full', item.look)} />
          </span>
          {item.label}
        </li>
      ))}
    </ul>
  )
}
