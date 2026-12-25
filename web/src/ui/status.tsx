import {
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  CircleDashedIcon,
  PauseCircleIcon,
  WarningCircleIcon,
  WarningIcon,
  type Icon,
} from '@phosphor-icons/react'
import type { MonitorStatus, MonitorSummary, Severity } from '../../../shared/types.ts'
import { cx } from './cx.ts'

interface Look {
  label: string
  icon: Icon
  dot: string
  badge: string
}

const looks: Record<MonitorStatus, Look> = {
  up: { label: 'Up', icon: CheckCircleIcon, dot: 'bg-ok', badge: 'bg-ok-wash text-ok-ink' },
  degraded: { label: 'Degraded', icon: WarningIcon, dot: 'bg-warn', badge: 'bg-warn-wash text-warn-ink' },
  down: { label: 'Down', icon: WarningCircleIcon, dot: 'bg-bad', badge: 'bg-bad-wash text-bad-ink' },
  pending: { label: 'First check', icon: CircleDashedIcon, dot: 'bg-edge', badge: 'bg-ink/7 text-soft' },
  paused: { label: 'Paused', icon: PauseCircleIcon, dot: 'bg-socket', badge: 'bg-ink/7 text-soft' },
}

export const statusLabel = (status: MonitorStatus) => looks[status].label

export function Lamp({ status, className }: { status: MonitorStatus; className?: string }) {
  const { dot } = looks[status]
  const urgent = status === 'down' || status === 'degraded'
  return (
    <span aria-hidden="true" className={cx('relative inline-flex size-3 shrink-0', className)}>
      {urgent && <span className={cx('absolute inset-0 animate-breathe rounded-full opacity-50', dot)} />}
      <span
        className={cx('relative size-full', status === 'down' ? 'rotate-45 rounded-[2px]' : 'rounded-t-full rounded-b-[2px]', dot)}
      />
    </span>
  )
}

const badge = 'inline-flex items-center gap-1.5 rounded-full py-1 pr-2.5 pl-1.5 text-sm font-medium whitespace-nowrap'

export function StatusBadge({ status }: { status: MonitorStatus }) {
  const { icon: IconGlyph, label, badge: tone } = looks[status]
  return (
    <span className={cx(badge, tone)}>
      <IconGlyph weight="duotone" className="size-4.5" />
      {label}
    </span>
  )
}

export function MonitorBadges({ monitor }: { monitor: Pick<MonitorSummary, 'status' | 'suspect' | 'flapping'> }) {
  return (
    <span className="flex flex-wrap gap-2">
      <StatusBadge status={monitor.status} />
      {monitor.suspect && (
        <span className={cx(badge, 'bg-warn-wash text-warn-ink')}>
          <ArrowsClockwiseIcon weight="duotone" className="size-4.5" />
          Confirming a failure
        </span>
      )}
      {monitor.flapping && (
        <span className={cx(badge, 'bg-warn-wash text-warn-ink')}>
          <ArrowsClockwiseIcon weight="duotone" className="size-4.5" />
          Unstable
        </span>
      )}
    </span>
  )
}

export function severityStatus(severity: Severity, resolved: boolean): MonitorStatus {
  if (resolved) return 'up'
  return severity === 'outage' ? 'down' : 'degraded'
}

export function IncidentBadge({ severity, resolved }: { severity: Severity; resolved: boolean }) {
  const { icon: IconGlyph, badge: tone } = looks[severityStatus(severity, resolved)]
  return (
    <span className={cx(badge, tone)}>
      <IconGlyph weight="duotone" className="size-4.5" />
      {resolved ? 'Resolved' : severity === 'outage' ? 'Outage' : 'Degraded'}
    </span>
  )
}
