import { useState, type FormEvent } from 'react'
import {
  ArrowDownRightIcon,
  ArrowLeftIcon,
  ArrowsClockwiseIcon,
  ArrowUpRightIcon,
  ChatTextIcon,
  CheckCircleIcon,
  EyeIcon,
  HandPalmIcon,
  SirenIcon,
  SunHorizonIcon,
  type Icon,
} from '@phosphor-icons/react'
import type { Incident, IncidentDetail, IncidentEventKind } from '../../../shared/types.ts'
import { request, toRequestError } from '../lib/api.ts'
import { formatDate, formatDuration, formatMoment, formatTime } from '../lib/format.ts'
import { useNow, useTitle } from '../lib/hooks.ts'
import { invalidate, useQuery } from '../lib/query.ts'
import { Link } from '../lib/router.tsx'
import { mergeTimeline, type TimelineEntry } from '../lib/timeline.ts'
import { Button } from '../ui/button.tsx'
import { cx } from '../ui/cx.ts'
import { TextArea, Toggle } from '../ui/form.tsx'
import { IncidentBadge, Lamp, severityStatus } from '../ui/status.tsx'
import { LoadFailure, LoadingRows, Notice, Panel, PanelHead } from '../ui/surface.tsx'
import { showFailure, showToast } from '../ui/toast.tsx'

function IncidentRow({ incident }: { incident: Incident }) {
  const now = useNow()
  const resolved = incident.resolvedAt !== null
  const length = formatDuration((incident.resolvedAt ?? now) - incident.openedAt)
  return (
    <li className="relative flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 transition-colors hover:bg-sunken">
      <Lamp status={severityStatus(incident.severity, resolved)} />
      <div className="min-w-0 flex-1 basis-56">
        <Link href={`/incidents/${incident.id}`} className="block truncate font-semibold after:absolute after:inset-0">
          {incident.monitorName}
        </Link>
        <p className="truncate text-sm text-faint">{incident.cause}</p>
      </div>
      <p className="text-sm text-soft tabular-nums max-sm:w-full max-sm:pl-7">
        {formatDate(incident.openedAt)}, {formatTime(incident.openedAt)} for {length}
      </p>
      <span className="max-sm:hidden">
        <IncidentBadge severity={incident.severity} resolved={resolved} />
      </span>
    </li>
  )
}

function IncidentGroup({ title, incidents }: { title: string; incidents: Incident[] }) {
  return (
    <Panel>
      <PanelHead title={title} />
      <ul className="divide-y divide-line border-t border-line">
        {incidents.map((incident) => (
          <IncidentRow key={incident.id} incident={incident} />
        ))}
      </ul>
    </Panel>
  )
}

export function IncidentsPage() {
  const { data, error, retry } = useQuery<Incident[]>('/api/incidents')
  useTitle('Incidents on Lumenboard')
  if (!data) return <Panel>{error ? <LoadFailure error={error} retry={retry} /> : <LoadingRows />}</Panel>
  const open = data.filter((incident) => incident.resolvedAt === null)
  const resolved = data.filter((incident) => incident.resolvedAt !== null)
  return (
    <div className="grid animate-rise gap-6">
      <h1 className="text-4xl font-bold tracking-tight">
        {open.length === 0 ? 'No open incidents.' : `${open.length} open right now.`}
      </h1>
      {data.length === 0 && (
        <Panel>
          <Notice icon={SunHorizonIcon} title="A clean record">
            Incidents open on their own when checks keep failing, and close when the service recovers.
          </Notice>
        </Panel>
      )}
      {open.length > 0 && <IncidentGroup title="Open" incidents={open} />}
      {resolved.length > 0 && <IncidentGroup title="Resolved" incidents={resolved} />}
    </div>
  )
}

const eventLooks: Record<IncidentEventKind, { title: string; icon: Icon; tone: string }> = {
  opened: { title: 'Incident opened', icon: SirenIcon, tone: 'bg-bad-wash text-bad-ink' },
  escalated: { title: 'Became an outage', icon: ArrowUpRightIcon, tone: 'bg-bad-wash text-bad-ink' },
  eased: { title: 'Eased to degraded', icon: ArrowDownRightIcon, tone: 'bg-warn-wash text-warn-ink' },
  flapping: { title: 'Unstable', icon: ArrowsClockwiseIcon, tone: 'bg-warn-wash text-warn-ink' },
  acknowledged: { title: 'Acknowledged', icon: HandPalmIcon, tone: 'bg-ink/7 text-soft' },
  note: { title: 'Note', icon: ChatTextIcon, tone: 'bg-ink/7 text-soft' },
  resolved: { title: 'Resolved', icon: CheckCircleIcon, tone: 'bg-ok-wash text-ok-ink' },
}

function TimelineItem({ entry }: { entry: TimelineEntry }) {
  const { title, icon: IconGlyph, tone } = eventLooks[entry.kind]
  const isPublicNote = entry.kind === 'note' && entry.isPublic
  return (
    <li className="group relative flex gap-4 pb-7 last:pb-0">
      <span aria-hidden="true" className="absolute top-10 bottom-1 left-4.5 w-px bg-line group-last:hidden" />
      <span className={cx('grid size-9 shrink-0 place-items-center rounded-full', tone)}>
        <IconGlyph weight="duotone" className="size-5" />
      </span>
      <div className="min-w-0 pt-1">
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="font-semibold">{isPublicNote ? 'Public update' : title}</span>
          <time dateTime={new Date(entry.at).toISOString()} className="text-sm text-faint tabular-nums">
            {formatMoment(entry.at)}
          </time>
        </p>
        <p className="mt-0.5 wrap-break-word whitespace-pre-wrap text-soft">{entry.message}</p>
        {(entry.publicMessage || entry.isPublic) && (
          <p className="mt-1.5 flex items-center gap-1.5 text-sm text-faint">
            <EyeIcon weight="duotone" className="size-4 shrink-0" />
            {entry.publicMessage ? `Status page says: ${entry.publicMessage}` : 'Shown on the status page'}
          </p>
        )}
      </div>
    </li>
  )
}

function NoteForm({ incidentId }: { incidentId: number }) {
  const [message, setMessage] = useState('')
  const [isPublic, setPublic] = useState(false)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      await request('POST', `/api/incidents/${incidentId}/notes`, { message, isPublic })
      invalidate('/api/incidents')
      setMessage('')
      setError(undefined)
      showToast(isPublic ? 'Update posted to the status page' : 'Note added')
    } catch (failure) {
      const problem = toRequestError(failure)
      setError(problem.fields['message'] ?? problem.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <TextArea
        label="Add to the timeline"
        placeholder="What do you know, and what happens next?"
        maxLength={2000}
        value={message}
        error={error}
        onChange={(event) => setMessage(event.target.value)}
      />
      <Toggle
        label="Post on the status page"
        hint="Off keeps this note between you and the board."
        checked={isPublic}
        onChange={setPublic}
      />
      <Button type="submit" look="primary" busy={busy} className="justify-self-start">
        {isPublic ? 'Post update' : 'Add note'}
      </Button>
    </form>
  )
}

export function IncidentPage({ id }: { id: number }) {
  const now = useNow()
  const { data: incident, error, retry } = useQuery<IncidentDetail>(`/api/incidents/${id}`)
  const [busy, setBusy] = useState(false)
  useTitle(incident ? `${incident.monitorName} incident on Lumenboard` : 'Lumenboard')
  if (!incident) return <Panel>{error ? <LoadFailure error={error} retry={retry} /> : <LoadingRows />}</Panel>
  const resolved = incident.resolvedAt !== null
  const verb = resolved ? 'was' : 'has been'
  const state = incident.severity === 'outage' ? 'down' : 'degraded'

  const acknowledge = async () => {
    setBusy(true)
    try {
      await request('POST', `/api/incidents/${id}/acknowledge`)
      invalidate('/api/incidents')
      showToast('Acknowledged')
    } catch (failure) {
      showFailure(failure)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid animate-rise gap-6">
      <Link href="/incidents" className="flex w-fit items-center gap-1.5 rounded-sm text-sm text-soft hover:text-ink">
        <ArrowLeftIcon weight="duotone" className="size-4" />
        Incidents
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div className="grid min-w-0 gap-3">
          <span>
            <IncidentBadge severity={incident.severity} resolved={resolved} />
          </span>
          <h1 className="text-4xl font-bold tracking-tight wrap-break-word">
            <Link
              href={`/monitors/${incident.monitorId}`}
              className="rounded-sm decoration-edge decoration-2 underline-offset-4 hover:underline"
            >
              {incident.monitorName}
            </Link>{' '}
            {verb} {state} for {formatDuration((incident.resolvedAt ?? now) - incident.openedAt)}
          </h1>
          <p className="text-lg text-soft">{incident.cause}</p>
        </div>
        {!resolved && incident.acknowledgedAt === null && (
          <Button look="primary" busy={busy} onClick={() => void acknowledge()}>
            <HandPalmIcon weight="duotone" className="size-5" />
            Acknowledge
          </Button>
        )}
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[1.5fr_1fr]">
        <Panel>
          <PanelHead title="Timeline" />
          <ol className="px-5 pt-2 pb-6">
            {mergeTimeline(incident.events).map((entry) => (
              <TimelineItem key={entry.id} entry={entry} />
            ))}
          </ol>
        </Panel>
        <Panel className="p-5">
          <NoteForm incidentId={id} />
        </Panel>
      </div>
    </div>
  )
}
