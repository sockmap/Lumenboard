import { MoonStarsIcon, SunHorizonIcon } from '@phosphor-icons/react'
import type { IncidentEventKind, PublicIncident, PublicMonitor, PublicStatus } from '../../../shared/types.ts'
import { LampLegend, LampStrip, lampsFromDays } from '../charts/strip.tsx'
import { formatDate, formatDuration, formatMoment, formatUptime, plural } from '../lib/format.ts'
import { useNow, useTitle } from '../lib/hooks.ts'
import { useLiveStatus } from '../lib/live.ts'
import { useQuery } from '../lib/query.ts'
import { LampMark } from '../ui/brand.tsx'
import { cx } from '../ui/cx.ts'
import { IncidentBadge, Lamp, StatusBadge } from '../ui/status.tsx'
import { LoadFailure, LoadingRows, Notice, Panel, PanelHead } from '../ui/surface.tsx'
import { ThemeSwitch } from '../ui/theme-choice.tsx'

interface Summary {
  text: string
  status: 'up' | 'degraded' | 'down' | 'pending'
  wash: string
}

function summarise(monitors: PublicMonitor[]): Summary {
  const inState = (status: PublicMonitor['status']) => monitors.filter((monitor) => monitor.status === status)
  const down = inState('down')
  const degraded = inState('degraded')
  if (down.length > 0) {
    const text = down.length === 1 ? `${down[0]?.name} is down` : `${down.length} services are down`
    return { text, status: 'down', wash: 'bg-bad-wash text-bad-ink' }
  }
  if (degraded.length > 0) {
    const text = degraded.length === 1 ? `${degraded[0]?.name} is degraded` : `${degraded.length} services are degraded`
    return { text, status: 'degraded', wash: 'bg-warn-wash text-warn-ink' }
  }
  if (inState('up').length === 0) return { text: 'No current results', status: 'pending', wash: 'bg-ink/7 text-ink' }
  return { text: 'Everything is up', status: 'up', wash: 'bg-ok-wash text-ok-ink' }
}

function MonitorHistory({ monitor }: { monitor: PublicMonitor }) {
  return (
    <li className="grid gap-3 px-5 py-5">
      <div className="flex items-center justify-between gap-4">
        <h3 className="min-w-0 truncate font-semibold">{monitor.name}</h3>
        <StatusBadge status={monitor.status} />
      </div>
      <LampStrip focusable lamps={lampsFromDays(monitor.days)} label={`${monitor.name}, last 90 days`} className="h-9" />
      <div className="flex justify-between text-sm text-faint">
        <span>90 days ago</span>
        <span className="text-soft">
          {monitor.uptime === null ? 'No data yet' : `${formatUptime(monitor.uptime)} uptime`}
        </span>
        <span>Today</span>
      </div>
    </li>
  )
}

const updateTitles: Record<IncidentEventKind, string> = {
  opened: 'Detected',
  escalated: 'Worsened',
  eased: 'Improving',
  flapping: 'Unstable',
  acknowledged: 'Acknowledged',
  note: 'Update',
  resolved: 'Resolved',
}

function IncidentStory({ incident }: { incident: PublicIncident }) {
  const now = useNow()
  return (
    <li className="grid gap-4 px-5 py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {incident.monitorName}, {formatDate(incident.openedAt)}
          <span className="font-normal text-faint">
            {' '}
            for {formatDuration((incident.resolvedAt ?? now) - incident.openedAt)}
          </span>
        </h3>
        <IncidentBadge severity={incident.severity} resolved={incident.resolvedAt !== null} />
      </div>
      <ol className="grid gap-3">
        {incident.updates.toReversed().map((update, index) => (
          <li key={index} className="grid gap-x-4 sm:grid-cols-[7.5rem_1fr]">
            <span className="text-sm font-medium">{updateTitles[update.kind]}</span>
            <div>
              <p className="wrap-break-word whitespace-pre-wrap text-soft">{update.message}</p>
              <time dateTime={new Date(update.at).toISOString()} className="text-sm text-faint">
                {formatMoment(update.at)}
              </time>
            </div>
          </li>
        ))}
      </ol>
    </li>
  )
}

function StatusBody({ status }: { status: PublicStatus }) {
  if (status.monitors.length === 0) {
    return (
      <Panel>
        <Notice icon={MoonStarsIcon} title="No services listed yet">
          The operator has not chosen any services to show here.
        </Notice>
      </Panel>
    )
  }
  const summary = summarise(status.monitors)
  return (
    <>
      <div className={cx('flex items-center gap-4 rounded-panel px-6 py-6', summary.wash)}>
        <Lamp status={summary.status} className="size-4" />
        <p className="text-2xl font-bold tracking-tight sm:text-3xl">{summary.text}</p>
      </div>
      <Panel>
        <PanelHead title="Services" note={`${plural(status.monitors.length, 'service')}, days counted in UTC`} />
        <ul className="divide-y divide-line border-t border-line">
          {status.monitors.map((monitor, index) => (
            <MonitorHistory key={index} monitor={monitor} />
          ))}
        </ul>
        <div className="border-t border-line px-5 py-3">
          <LampLegend />
        </div>
      </Panel>
      <Panel>
        <PanelHead title="Incidents" note="Last 14 days" />
        {status.incidents.length === 0 ? (
          <Notice icon={SunHorizonIcon} title="Quiet">
            Nothing went wrong in this period.
          </Notice>
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {status.incidents.map((incident) => (
              <IncidentStory key={incident.id} incident={incident} />
            ))}
          </ul>
        )}
      </Panel>
    </>
  )
}

export function StatusPage() {
  const live = useLiveStatus()
  const { data, error, retry } = useQuery<PublicStatus>('/api/status')
  useTitle(data?.title ?? 'Service status')
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-4 py-10 sm:py-16">
      {data && (
        <header>
          <h1 className="text-4xl font-bold tracking-tight wrap-break-word">{data.title}</h1>
          {data.description && <p className="mt-2 text-lg whitespace-pre-wrap text-soft">{data.description}</p>}
        </header>
      )}
      {!data && <Panel>{error ? <LoadFailure error={error} retry={retry} /> : <LoadingRows />}</Panel>}
      {data && <StatusBody status={data} />}
      <footer className="flex flex-wrap items-center justify-between gap-4 text-sm text-faint">
        <span className="flex items-center gap-2">
          <LampMark className="size-6" />
          Lumenboard{live === 'lost' && ', reconnecting'}
        </span>
        <ThemeSwitch />
      </footer>
    </main>
  )
}
