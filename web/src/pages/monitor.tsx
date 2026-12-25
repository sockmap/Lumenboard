import { useState, type ReactNode } from 'react'
import {
  ArrowLeftIcon,
  ArrowsClockwiseIcon,
  CertificateIcon,
  ChartLineIcon,
  PauseIcon,
  PencilSimpleIcon,
  PlayIcon,
  SirenIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import type {
  CheckRecord,
  Incident,
  LatencyPoint,
  MonitorConfig,
  MonitorDetail,
  Outcome,
  Range,
} from '../../../shared/types.ts'
import { LatencyChart } from '../charts/latency.tsx'
import { LampLegend, LampStrip, lampsFromDays } from '../charts/strip.tsx'
import { request } from '../lib/api.ts'
import {
  formatAgo,
  formatClock,
  formatDuration,
  formatInterval,
  formatLatency,
  formatMoment,
  formatUptime,
  plural,
} from '../lib/format.ts'
import { useNow, useTitle } from '../lib/hooks.ts'
import { invalidate, useQuery } from '../lib/query.ts'
import { rangeOptions, youngMs } from '../lib/ranges.ts'
import { Link, navigate } from '../lib/router.tsx'
import { Button } from '../ui/button.tsx'
import { cx } from '../ui/cx.ts'
import { ConfirmDialog } from '../ui/dialog.tsx'
import { Segmented } from '../ui/form.tsx'
import { IncidentBadge, MonitorBadges } from '../ui/status.tsx'
import { Bone, LoadFailure, LoadingRows, Notice, Panel, PanelHead } from '../ui/surface.tsx'
import { showFailure, showToast } from '../ui/toast.tsx'
import { MonitorForm } from './monitor-form.tsx'

const dayMs = 86_400_000

function targetText(config: MonitorConfig): string {
  if (config.kind === 'http') return config.target
  return config.target.includes(':') ? `[${config.target}]:${config.port}` : `${config.target}:${config.port}`
}

function routine(config: MonitorConfig): string {
  const retries = config.retries === 0 ? 'no quick retries' : plural(config.retries, 'quick retry', 'quick retries')
  const opens = plural(config.failureThreshold, 'failed check')
  const closes = plural(config.recoveryThreshold, 'pass', 'passes')
  return `Checked every ${formatInterval(config.intervalSeconds)} with ${retries}. An incident opens after ${opens} and closes after ${closes}.`
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-line px-5 py-4 max-sm:nth-[n+3]:border-t max-sm:even:border-l sm:not-first:border-l">
      <dt className="text-sm text-faint">{label}</dt>
      <dd className="mt-0.5 text-2xl font-semibold tracking-tight">{children}</dd>
    </div>
  )
}

function Figures({ monitor }: { monitor: MonitorDetail }) {
  const { uptimes } = monitor
  return (
    <Panel>
      <dl className="grid grid-cols-2 sm:grid-cols-4">
        <Figure label="Uptime, 24 hours">{formatUptime(uptimes.day)}</Figure>
        <Figure label="7 days">{formatUptime(uptimes.week)}</Figure>
        <Figure label="30 days">{formatUptime(uptimes.month)}</Figure>
        <Figure label="90 days">{formatUptime(uptimes.quarter)}</Figure>
      </dl>
    </Panel>
  )
}

function CertificateLine({ expiresAt }: { expiresAt: number }) {
  const now = useNow()
  const days = Math.floor((expiresAt - now) / dayMs)
  return (
    <p className="flex items-center gap-2 text-soft">
      <CertificateIcon weight="duotone" className="size-5 shrink-0 text-brand" />
      {days < 0 ? 'Certificate has expired' : `Certificate valid for ${plural(days, 'more day')}`}
    </p>
  )
}

function LatencyPanel({ monitor }: { monitor: MonitorDetail }) {
  const [range, setRange] = useState<Range>(() => (Date.now() - monitor.createdAt < youngMs ? '1h' : '24h'))
  const { data, error, retry } = useQuery<LatencyPoint[]>(`/api/monitors/${monitor.id}/latency?range=${range}`)
  const [held, setHeld] = useState<{ range: Range; points: LatencyPoint[] } | null>(null)
  if (data && data !== held?.points) setHeld({ range, points: data })
  const empty = held?.points.every((point) => point.checks === 0) ?? false
  return (
    <Panel>
      <PanelHead title="Response time">
        <Segmented label="Time range" options={rangeOptions} value={range} onChange={setRange} />
      </PanelHead>
      <div className="px-5 pb-5">
        {!held && !error && <Bone className="h-72" />}
        {!held && error && <LoadFailure error={error} retry={retry} />}
        {held && empty && (
          <Notice icon={ChartLineIcon} title="Nothing measured yet">
            Response times appear here after the first checks in this period.
          </Notice>
        )}
        {held && !empty && (
          <div className={cx('transition-opacity', !data && 'opacity-60')}>
            <LatencyChart points={held.points} range={held.range} />
          </div>
        )}
      </div>
    </Panel>
  )
}

function HistoryPanel({ monitor }: { monitor: MonitorDetail }) {
  return (
    <Panel>
      <PanelHead title="Last 90 days" note="One lamp per day, counted in UTC" />
      <div className="grid gap-3 px-5 pb-5">
        <LampStrip focusable lamps={lampsFromDays(monitor.days)} label="Daily history" className="h-12" />
        <div className="flex justify-between text-sm text-faint">
          <span>90 days ago</span>
          <span>Today</span>
        </div>
        <LampLegend />
      </div>
    </Panel>
  )
}

function IncidentList({ incidents }: { incidents: Incident[] }) {
  const now = useNow()
  return (
    <Panel>
      <PanelHead title="Incidents" />
      {incidents.length === 0 ? (
        <Notice icon={SirenIcon} title="None so far">
          When checks keep failing, the incident and its timeline appear here.
        </Notice>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {incidents.map((incident) => (
            <li key={incident.id} className="relative grid gap-1.5 px-5 py-3.5 transition-colors hover:bg-sunken">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <IncidentBadge severity={incident.severity} resolved={incident.resolvedAt !== null} />
                <span className="text-sm text-faint">
                  {formatMoment(incident.openedAt)}, {formatDuration((incident.resolvedAt ?? now) - incident.openedAt)}
                </span>
              </div>
              <Link href={`/incidents/${incident.id}`} className="font-medium after:absolute after:inset-0">
                {incident.cause}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

const outcomeMarks: Record<Outcome, { label: string; look: string }> = {
  ok: { label: 'Passed', look: 'h-2 bg-ok' },
  degraded: { label: 'Degraded', look: 'h-3 bg-warn' },
  down: { label: 'Failed', look: 'h-4 bg-bad' },
}

function CheckRow({ check, now }: { check: CheckRecord; now: number }) {
  const { label, look } = outcomeMarks[check.outcome]
  return (
    <tr>
      <td className="py-2.5 pr-3 pl-5">
        <span className="flex items-center gap-2.5">
          <span aria-hidden="true" className="flex h-4 w-2 shrink-0 items-center">
            <span className={cx('w-2 rounded-full', look)} />
          </span>
          <span className="sr-only">{label}: </span>
          <span>
            {check.message}
            {check.attempts > 1 && <span className="text-faint"> after {check.attempts} tries</span>}
          </span>
        </span>
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap text-faint">{formatClock(check.at, now)}</td>
      <td className="py-2.5 pr-5 pl-3 text-right whitespace-nowrap">{formatLatency(check.latencyMs)}</td>
    </tr>
  )
}

function CheckTable({ checks }: { checks: CheckRecord[] }) {
  const now = useNow()
  return (
    <Panel>
      <PanelHead title="Recent checks" />
      {checks.length === 0 ? (
        <p className="px-5 pb-6 text-soft">The first check is on its way.</p>
      ) : (
        <div className="relative max-h-96 overflow-auto border-t border-line">
          <table className="w-full text-left text-sm">
            <thead className="sr-only">
              <tr>
                <th scope="col">Result</th>
                <th scope="col">Time</th>
                <th scope="col">Response time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {checks.map((check) => (
                <CheckRow key={check.id} check={check} now={now} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

type Task = 'check' | 'pause' | 'delete'

function Actions({ monitor }: { monitor: MonitorDetail }) {
  const [busy, setBusy] = useState<Task | null>(null)
  const [dialog, setDialog] = useState<'edit' | 'delete' | null>(null)
  const paused = monitor.status === 'paused'
  const path = `/api/monitors/${monitor.id}`

  const run = async (task: Task, method: string, address: string, done: string) => {
    setBusy(task)
    try {
      await request(method, address)
      invalidate(task === 'delete' ? '/api/monitors?' : '/api/monitors')
      if (task === 'delete') navigate('/')
      showToast(done)
    } catch (error) {
      showFailure(error)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-wrap gap-2 max-sm:gap-1.5 max-sm:[&>button:not(:last-of-type)]:px-2.5">
      <Button
        look="primary"
        busy={busy === 'check'}
        disabled={paused}
        onClick={() => void run('check', 'POST', `${path}/check`, 'Check finished')}
      >
        <ArrowsClockwiseIcon weight="duotone" className={cx('size-5', busy === 'check' && 'animate-spin')} />
        Check now
      </Button>
      <Button
        busy={busy === 'pause'}
        onClick={() => void run('pause', 'POST', `${path}/${paused ? 'resume' : 'pause'}`, paused ? 'Checking again' : 'Paused')}
      >
        {paused ? <PlayIcon weight="duotone" className="size-5" /> : <PauseIcon weight="duotone" className="size-5" />}
        {paused ? 'Resume' : 'Pause'}
      </Button>
      <Button onClick={() => setDialog('edit')}>
        <PencilSimpleIcon weight="duotone" className="size-5" />
        Edit
      </Button>
      <Button look="danger" size="icon" aria-label="Delete monitor" title="Delete monitor" onClick={() => setDialog('delete')}>
        <TrashIcon weight="duotone" className="size-5" />
      </Button>
      {dialog === 'edit' && <MonitorForm monitor={monitor} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && (
        <ConfirmDialog
          title={`Delete ${monitor.config.name}?`}
          action="Delete monitor"
          busy={busy === 'delete'}
          onConfirm={() => void run('delete', 'DELETE', path, `${monitor.config.name} was deleted`)}
          onClose={() => setDialog(null)}
        >
          Its checks, uptime history and incidents are deleted too. This cannot be undone. To keep the history, pause it
          instead.
        </ConfirmDialog>
      )}
    </div>
  )
}

function Heading({ monitor }: { monitor: MonitorDetail }) {
  const now = useNow()
  return (
    <div className="flex flex-wrap items-end justify-between gap-6">
      <div className="grid min-w-0 gap-3">
        <MonitorBadges monitor={monitor} />
        <h1 className="text-4xl font-bold tracking-tight wrap-break-word">{monitor.config.name}</h1>
        <p className="font-mono text-sm break-all text-soft">{targetText(monitor.config)}</p>
        <p className="text-soft">
          {monitor.lastCheckAt === null
            ? 'Not checked yet'
            : `${monitor.lastMessage}, ${formatAgo(monitor.lastCheckAt, now)}`}
        </p>
      </div>
      <Actions monitor={monitor} />
    </div>
  )
}

export function MonitorPage({ id }: { id: number }) {
  const { data: monitor, error, retry } = useQuery<MonitorDetail>(`/api/monitors/${id}`)
  useTitle(monitor ? `${monitor.config.name} on Lumenboard` : 'Lumenboard')
  if (!monitor) return <Panel>{error ? <LoadFailure error={error} retry={retry} /> : <LoadingRows rows={6} />}</Panel>
  return (
    <div className="grid animate-rise gap-6">
      <Link href="/" className="flex w-fit items-center gap-1.5 rounded-sm text-sm text-soft hover:text-ink">
        <ArrowLeftIcon weight="duotone" className="size-4" />
        Board
      </Link>
      <Heading monitor={monitor} />
      <Figures monitor={monitor} />
      <LatencyPanel monitor={monitor} />
      <HistoryPanel monitor={monitor} />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <IncidentList incidents={monitor.incidents} />
        <CheckTable checks={monitor.recentChecks} />
      </div>
      <div className="grid gap-2 px-1 text-sm">
        {monitor.certExpiresAt !== null && <CertificateLine expiresAt={monitor.certExpiresAt} />}
        <p className="text-faint">{routine(monitor.config)}</p>
      </div>
    </div>
  )
}
