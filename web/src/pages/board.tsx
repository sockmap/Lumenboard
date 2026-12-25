import { useState } from 'react'
import { LightbulbFilamentIcon, PlusIcon } from '@phosphor-icons/react'
import type { MonitorStatus, MonitorSummary, Range } from '../../../shared/types.ts'
import { LampLegend, LampStrip, lampsFromStrip } from '../charts/strip.tsx'
import { formatAgo, formatDuration, formatLatency, formatUptime, plural } from '../lib/format.ts'
import { useNow, useStored, useTitle } from '../lib/hooks.ts'
import { useQuery } from '../lib/query.ts'
import { rangeOptions, rangeStarts, ranges, youngMs } from '../lib/ranges.ts'
import { Link } from '../lib/router.tsx'
import { Button } from '../ui/button.tsx'
import { cx } from '../ui/cx.ts'
import { Segmented } from '../ui/form.tsx'
import { Lamp, statusLabel } from '../ui/status.tsx'
import { LoadFailure, LoadingRows, Notice, Panel } from '../ui/surface.tsx'
import { MonitorForm } from './monitor-form.tsx'

const urgency: Record<MonitorStatus, number> = { down: 0, degraded: 1, pending: 2, up: 3, paused: 4 }
const columns = 'lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_5.5rem_5.5rem]'

function headline(monitors: MonitorSummary[]): string {
  const active = monitors.filter((monitor) => monitor.status !== 'paused')
  const down = active.filter((monitor) => monitor.status === 'down')
  const degraded = active.filter((monitor) => monitor.status === 'degraded')
  if (active.length === 0) return 'Every monitor is paused.'
  if (down.length === 1) return `${down[0]?.config.name} is down.`
  if (down.length > 1) return `${down.length} of ${active.length} are down.`
  if (degraded.length === 1) return `${degraded[0]?.config.name} is degraded.`
  if (degraded.length > 1) return `${degraded.length} of ${active.length} are degraded.`
  if (active.some((monitor) => monitor.status === 'pending')) return 'Waiting for the first results.'
  return active.length === 1 ? 'The light is on.' : `All ${active.length} lights are on.`
}

function Subline({ monitors }: { monitors: MonitorSummary[] }) {
  const now = useNow()
  const latest = Math.max(0, ...monitors.map((monitor) => monitor.lastCheckAt ?? 0))
  const suspects = monitors.filter((monitor) => monitor.suspect).length
  return (
    <p className="mt-2 text-lg text-soft">
      {latest === 0 ? 'No checks have finished yet.' : `Last check ${formatAgo(latest, now)}.`}
      {suspects > 0 && ` Confirming ${plural(suspects, 'possible failure')}.`}
    </p>
  )
}

function statusLine(monitor: MonitorSummary, now: number): string {
  if (monitor.status === 'down' || monitor.status === 'degraded') return monitor.lastMessage ?? statusLabel(monitor.status)
  if (monitor.status === 'up') return `Up for ${formatDuration(now - monitor.statusSince)}`
  return statusLabel(monitor.status)
}

function MonitorRow({ monitor }: { monitor: MonitorSummary }) {
  const now = useNow()
  const { status, config } = monitor
  return (
    <li
      className={cx(
        'relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-4 transition-colors hover:bg-sunken',
        columns,
      )}
    >
      <div className="flex min-w-0 items-center gap-3.5">
        <Lamp status={status} />
        <div className="min-w-0">
          <Link
            href={`/monitors/${monitor.id}`}
            className="block truncate font-semibold after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-control focus-visible:after:outline-2 focus-visible:after:outline-brand"
          >
            {config.name}
          </Link>
          <p className="truncate text-sm text-faint">{statusLine(monitor, now)}</p>
        </div>
      </div>
      <LampStrip
        lamps={lampsFromStrip(monitor.strip)}
        label={`${config.name} history`}
        className="z-10 max-lg:order-last max-lg:col-span-2"
      />
      <p className="text-right tabular-nums max-lg:hidden">{formatLatency(monitor.lastLatencyMs)}</p>
      <p className="text-right font-medium tabular-nums">{formatUptime(monitor.uptime)}</p>
    </li>
  )
}

function BoardTable({ monitors, range }: { monitors: MonitorSummary[]; range: Range }) {
  const ordered = monitors.toSorted(
    (left, right) => urgency[left.status] - urgency[right.status] || left.config.name.localeCompare(right.config.name),
  )
  return (
    <Panel>
      <div className={cx('grid gap-6 border-b border-line px-5 py-2.5 text-sm text-faint max-lg:hidden', columns)}>
        <span>Monitor</span>
        <span className="flex justify-between">
          <span>{rangeStarts[range]}</span>
          <span>Now</span>
        </span>
        <span className="text-right">Latest</span>
        <span className="text-right">Uptime</span>
      </div>
      <ul className="divide-y divide-line">
        {ordered.map((monitor) => (
          <MonitorRow key={monitor.id} monitor={monitor} />
        ))}
      </ul>
      <div className="border-t border-line px-5 py-3">
        <LampLegend />
      </div>
    </Panel>
  )
}

export function BoardPage() {
  const [stored, setRange] = useStored<Range>('lumenboard-range', ranges)
  const [adding, setAdding] = useState(false)
  const [young, setYoung] = useState<boolean | null>(null)
  const range = stored ?? (young ? '1h' : '24h')
  const { data, error, retry } = useQuery<MonitorSummary[]>(`/api/monitors?range=${range}`)
  const [held, setHeld] = useState(data)
  if (data && data !== held) setHeld(data)
  if (young === null && data && data.length > 0) {
    setYoung(data.every((monitor) => Date.now() - monitor.createdAt < youngMs))
  }
  const monitors = data ?? held
  const troubled = monitors?.filter((monitor) => monitor.status === 'down' || monitor.status === 'degraded').length ?? 0
  useTitle(troubled > 0 ? `(${troubled}) Lumenboard` : 'Lumenboard')

  if (!monitors) {
    return <Panel>{error ? <LoadFailure error={error} retry={retry} /> : <LoadingRows rows={5} />}</Panel>
  }

  const form = adding && <MonitorForm onClose={() => setAdding(false)} />
  if (monitors.length === 0) {
    return (
      <Panel>
        <Notice
          icon={LightbulbFilamentIcon}
          title="The board is dark"
          action={
            <Button look="primary" onClick={() => setAdding(true)}>
              <PlusIcon weight="duotone" className="size-5" />
              Add your first monitor
            </Button>
          }
        >
          Add a website, a port or a certificate and Lumenboard starts checking it straight away.
        </Notice>
        {form}
      </Panel>
    )
  }

  return (
    <div className="grid animate-rise gap-6">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-6">
        <div className="min-w-0">
          <h1 className="text-4xl font-bold tracking-tight wrap-break-word sm:text-5xl">{headline(monitors)}</h1>
          <Subline monitors={monitors} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Segmented label="Time range" options={rangeOptions} value={range} onChange={setRange} />
          <Button look="primary" onClick={() => setAdding(true)}>
            <PlusIcon weight="duotone" className="size-5" />
            Add monitor
          </Button>
        </div>
      </div>
      {error && (
        <p className="rounded-control bg-warn-wash px-4 py-2.5 text-sm text-warn-ink">
          {error.message} Showing the last known state.
        </p>
      )}
      <div className={cx('transition-opacity', !data && 'opacity-60')}>
        <BoardTable monitors={monitors} range={range} />
      </div>
      {form}
    </div>
  )
}
