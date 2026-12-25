import { useState, type FormEvent } from 'react'
import {
  ArrowCounterClockwiseIcon,
  CheckCircleIcon,
  ClockCountdownIcon,
  CopyIcon,
  EyeIcon,
  EyeSlashIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  WarningCircleIcon,
  WebhooksLogoIcon,
  type Icon,
} from '@phosphor-icons/react'
import type { Delivery, DeliveryState, Webhook } from '../../../shared/types.ts'
import { request, toRequestError } from '../lib/api.ts'
import { formatDuration, formatMoment, plural } from '../lib/format.ts'
import { useNow, useTitle } from '../lib/hooks.ts'
import { invalidate, useQuery } from '../lib/query.ts'
import { Button } from '../ui/button.tsx'
import { cx } from '../ui/cx.ts'
import { ConfirmDialog, Dialog } from '../ui/dialog.tsx'
import { FormMessage, TextField, Toggle } from '../ui/form.tsx'
import { LoadFailure, LoadingRows, Notice, Panel } from '../ui/surface.tsx'
import { showFailure, showToast } from '../ui/toast.tsx'

const eventNames: Record<string, string> = {
  ping: 'Test message',
  'incident.opened': 'Incident opened',
  'incident.escalated': 'Became an outage',
  'incident.resolved': 'Incident resolved',
}

const stateLooks: Record<DeliveryState, { label: string; icon: Icon; tone: string }> = {
  delivered: { label: 'Delivered', icon: CheckCircleIcon, tone: 'text-ok' },
  pending: { label: 'Waiting', icon: ClockCountdownIcon, tone: 'text-warn' },
  failed: { label: 'Failed', icon: WarningCircleIcon, tone: 'text-bad' },
}

function WebhookForm({ webhook, onClose }: { webhook?: Webhook; onClose: () => void }) {
  const [name, setName] = useState(webhook?.name ?? '')
  const [url, setUrl] = useState(webhook?.url ?? '')
  const [enabled, setEnabled] = useState(webhook?.enabled ?? true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      const path = webhook ? `/api/webhooks/${webhook.id}` : '/api/webhooks'
      await request(webhook ? 'PUT' : 'POST', path, { name, url, enabled })
      invalidate('/api/webhooks')
      showToast(webhook ? 'Webhook updated' : 'Webhook added')
      onClose()
    } catch (error) {
      const failure = toRequestError(error)
      setErrors(failure.fields)
      setMessage(failure.message)
      setBusy(false)
    }
  }

  return (
    <Dialog title={webhook ? 'Edit webhook' : 'Add a webhook'} onClose={onClose}>
      <form onSubmit={submit} noValidate className="grid gap-5">
        <TextField
          label="Name"
          placeholder="On-call channel"
          value={name}
          error={errors['name']}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label="Address"
          className="font-mono"
          placeholder="https://example.com/hooks/lumenboard"
          spellCheck={false}
          autoCapitalize="none"
          value={url}
          error={errors['url']}
          onChange={(event) => setUrl(event.target.value)}
        />
        <Toggle label="Send notifications" checked={enabled} onChange={setEnabled} />
        <FormMessage text={message} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" look="primary" busy={busy}>
            {webhook ? 'Save changes' : 'Add webhook'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function SecretField({ secret }: { secret: string }) {
  const [shown, setShown] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret)
      showToast('Signing secret copied')
    } catch {
      setShown(true)
      showToast('Copying is blocked here. Select the secret instead', 'bad')
    }
  }
  return (
    <div className="flex min-w-0 items-center gap-1 text-sm">
      <span className="mr-2 shrink-0 text-faint">Signing secret</span>
      <code className="min-w-0 truncate font-mono">{shown ? secret : '•'.repeat(12)}</code>
      <Button look="ghost" size="icon" aria-label={shown ? 'Hide the secret' : 'Show the secret'} onClick={() => setShown(!shown)}>
        {shown ? <EyeSlashIcon weight="duotone" className="size-5" /> : <EyeIcon weight="duotone" className="size-5" />}
      </Button>
      <Button look="ghost" size="icon" aria-label="Copy the secret" onClick={() => void copy()}>
        <CopyIcon weight="duotone" className="size-5" />
      </Button>
    </div>
  )
}

function DeliveryRow({ delivery }: { delivery: Delivery }) {
  const now = useNow()
  const { label, icon: IconGlyph, tone } = stateLooks[delivery.state]
  const nextIn = delivery.nextAttemptAt === null ? 0 : delivery.nextAttemptAt - now
  const retry = async () => {
    try {
      await request('POST', `/api/deliveries/${delivery.id}/retry`)
      invalidate('/api/webhooks')
    } catch (error) {
      showFailure(error)
    }
  }
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm">
      <IconGlyph weight="duotone" className={cx('size-5 shrink-0', tone)} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{eventNames[delivery.event] ?? delivery.event}</p>
        <p className="text-faint">
          {label}
          {delivery.attempts > 0 && ` after ${plural(delivery.attempts, 'attempt')}`}
          {delivery.lastError && `. ${delivery.lastError}`}
          {nextIn > 0 && `. Next try in ${formatDuration(nextIn + 999)}`}
        </p>
      </div>
      <span className="text-faint max-sm:w-full max-sm:pl-9">{formatMoment(delivery.createdAt)}</span>
      {delivery.state === 'failed' && (
        <Button size="small" onClick={() => void retry()}>
          <ArrowCounterClockwiseIcon weight="duotone" className="size-4.5" />
          Send again
        </Button>
      )}
    </li>
  )
}

function WebhookCard({ webhook }: { webhook: Webhook }) {
  const deliveries = useQuery<Delivery[]>(`/api/webhooks/${webhook.id}/deliveries`)
  const [dialog, setDialog] = useState<'edit' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)

  const act = async (method: string, path: string, done: string) => {
    setBusy(true)
    try {
      await request(method, path)
      showToast(done)
    } catch (error) {
      showFailure(error)
    } finally {
      setBusy(false)
      setDialog(null)
      invalidate('/api/webhooks')
    }
  }

  return (
    <Panel>
      <div className="flex flex-wrap items-start justify-between gap-4 p-5">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">
            {webhook.name}
            {!webhook.enabled && <span className="ml-2 text-sm font-medium text-faint">Switched off</span>}
          </h2>
          <p className="font-mono text-sm break-all text-soft">{webhook.url}</p>
        </div>
        <div className="flex gap-2">
          <Button
            size="small"
            busy={busy}
            onClick={() => void act('POST', `/api/webhooks/${webhook.id}/test`, 'Test message queued')}
          >
            <PaperPlaneTiltIcon weight="duotone" className="size-4.5" />
            Send test
          </Button>
          <Button size="small" onClick={() => setDialog('edit')}>
            <PencilSimpleIcon weight="duotone" className="size-4.5" />
            Edit
          </Button>
          <Button size="small" look="danger" aria-label={`Delete ${webhook.name}`} onClick={() => setDialog('delete')}>
            <TrashIcon weight="duotone" className="size-4.5" />
          </Button>
        </div>
      </div>
      <div className="border-t border-line px-5 py-1.5">
        <SecretField secret={webhook.secret} />
      </div>
      {deliveries.data && deliveries.data.length > 0 && (
        <ul className="max-h-80 divide-y divide-line overflow-auto border-t border-line">
          {deliveries.data.map((delivery) => (
            <DeliveryRow key={delivery.id} delivery={delivery} />
          ))}
        </ul>
      )}
      {deliveries.data?.length === 0 && (
        <p className="border-t border-line px-5 py-4 text-sm text-faint">Nothing sent yet.</p>
      )}
      {dialog === 'edit' && <WebhookForm webhook={webhook} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && (
        <ConfirmDialog
          title={`Delete ${webhook.name}?`}
          action="Delete webhook"
          busy={busy}
          onConfirm={() => void act('DELETE', `/api/webhooks/${webhook.id}`, 'Webhook deleted')}
          onClose={() => setDialog(null)}
        >
          Waiting deliveries are dropped and the signing secret is gone for good.
        </ConfirmDialog>
      )}
    </Panel>
  )
}

export function WebhooksPage() {
  const { data, error, retry } = useQuery<Webhook[]>('/api/webhooks')
  const [adding, setAdding] = useState(false)
  useTitle('Webhooks on Lumenboard')
  if (!data) return <Panel>{error ? <LoadFailure error={error} retry={retry} /> : <LoadingRows />}</Panel>
  const addButton = (
    <Button look="primary" onClick={() => setAdding(true)}>
      <PlusIcon weight="duotone" className="size-5" />
      Add webhook
    </Button>
  )
  return (
    <div className="grid animate-rise gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-bold tracking-tight">Webhooks</h1>
          <p className="mt-2 max-w-xl text-lg text-soft">
            Lumenboard posts JSON when an incident opens, becomes an outage or resolves, and signs every message.
          </p>
        </div>
        {data.length > 0 && addButton}
      </div>
      {data.length === 0 && (
        <Panel>
          <Notice icon={WebhooksLogoIcon} title="Nobody is being told" action={addButton}>
            Point a webhook at your chat, pager or script so an outage reaches you when this tab is closed.
          </Notice>
        </Panel>
      )}
      {data.map((webhook) => (
        <WebhookCard key={webhook.id} webhook={webhook} />
      ))}
      {adding && <WebhookForm onClose={() => setAdding(false)} />}
    </div>
  )
}
