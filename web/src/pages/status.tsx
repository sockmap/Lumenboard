import { MoonStarsIcon, SunHorizonIcon } from '@phosphor-icons/react'
import type { IncidentEventKind, PublicIncident, PublicMonitor, PublicStatus } from '../../../shared/types.ts'
import { LampLegend, LampStrip, lampsFromDays } from '../charts/strip.tsx'
import { formatDate, formatDuration, formatMoment, formatUptime } from '../lib/format.ts'
import { useNow, useTitle } from '../lib/hooks.ts'
import { useLiveStatus } from '../lib/live.ts'
import { useQuery } from '../lib/query.ts'
import { WindowMark } from '../ui/brand.tsx'
import { IncidentBadge, StatusBadge } from '../ui/status.tsx'
import { Sky, Town } from '../ui/sky.tsx'
import { LoadFailure, LoadingRows, Notice, Panel, PanelHead } from '../ui/surface.tsx'
import { ThemeSwitch } from '../ui/theme-choice.tsx'

function summarise(monitors: PublicMonitor[]): string {
  const inState = (status: PublicMonitor['status']) => monitors.filter((monitor) => monitor.status === status)
  const down = inState('down')
  const degraded = inState('degraded')
  if (down.length > 0) return down.length === 1 ? `${down[0]?.name} is down` : `${down.length} services are down`
  if (degraded.length > 0) {
    return degraded.length === 1 ? `${degraded[0]?.name} is degraded` : `${degraded.length} services are degraded`
  }
  return inState('up').length === 0 ? 'No current results' : 'Everything is up'
}

function MonitorHistory({ monitor }: { monitor: PublicMonitor }) {
  return (
    <li className="grid gap-3 py-5">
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
  return (
    <>
      <section>
        <h2 className="border-b-2 border-edge pb-2.5 text-xl">Services</h2>
        <ul className="divide-y divide-line">
          {status.monitors.map((monitor, index) => (
            <MonitorHistory key={index} monitor={monitor} />
          ))}
        </ul>
        <div className="border-t border-line pt-4">
          <LampLegend />
        </div>
      </section>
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
  const residents = data?.monitors.map(({ name, status }, index) => ({ id: index + 1, name, status })) ?? []
  return (
    <main>
      <Sky
        title={data ? summarise(data.monitors) : 'Service status'}
        above={data && <p className="text-lg wrap-break-word text-soft">{data.title}</p>}
        scene={<Town residents={residents} label="A street at night whose houses stand for services" />}
      >
        {data?.description && <p className="max-w-xl whitespace-pre-wrap text-soft">{data.description}</p>}
      </Sky>
      <div className="mx-auto grid max-w-3xl gap-10 px-4 py-10">
        {data ? (
          <StatusBody status={data} />
        ) : (
          <Panel>{error ? <LoadFailure error={error} retry={retry} /> : <LoadingRows />}</Panel>
        )}
        <footer className="flex flex-wrap items-center justify-between gap-4 text-sm text-faint">
          <span className="flex items-center gap-2">
            <WindowMark className="size-7" />
            Lumenboard{live === 'lost' && ', reconnecting'}
          </span>
          <ThemeSwitch />
        </footer>
      </div>
    </main>
  )
}
