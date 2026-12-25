import { useState, type FormEvent, type ReactNode } from 'react'
import { ShieldCheckIcon } from '@phosphor-icons/react'
import type { SettingsView, StatusPageSettings } from '../../../shared/types.ts'
import { request, toRequestError } from '../lib/api.ts'
import { useTitle } from '../lib/hooks.ts'
import { invalidate, useQuery } from '../lib/query.ts'
import { useSession } from '../lib/session.tsx'
import { Button } from '../ui/button.tsx'
import { FormMessage, TextArea, TextField, Toggle } from '../ui/form.tsx'
import { Below, Sky } from '../ui/sky.tsx'
import { LoadFailure, LoadingRows, Panel } from '../ui/surface.tsx'
import { ThemeSwitch } from '../ui/theme-choice.tsx'
import { showToast } from '../ui/toast.tsx'

function Section({ title, about, children }: { title: string; about: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-10 gap-y-4 border-t border-line py-8 first:border-0 first:pt-0 last:pb-0 md:grid-cols-[16rem_1fr]">
      <div>
        <h2 className="text-xl">{title}</h2>
        <p className="mt-1 text-sm text-faint">{about}</p>
      </div>
      <div className="max-w-lg">{children}</div>
    </section>
  )
}

function useForm(work: () => Promise<void>) {
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setErrors({})
    setMessage('')
    try {
      await work()
    } catch (error) {
      const failure = toRequestError(error)
      setErrors(failure.fields)
      if (Object.keys(failure.fields).length === 0) setMessage(failure.message)
    } finally {
      setBusy(false)
    }
  }
  return { errors, message, busy, submit }
}

function StatusPageForm({ initial }: { initial: StatusPageSettings }) {
  const [page, setPage] = useState(initial)
  const { errors, message, busy, submit } = useForm(async () => {
    await request('PUT', '/api/settings', page)
    invalidate('/api/settings')
    showToast('Status page updated')
  })
  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      <Toggle
        label="Publish the status page"
        hint="Anyone who can reach this server can read it without signing in."
        checked={page.enabled}
        onChange={(enabled) => setPage({ ...page, enabled })}
      />
      <TextField
        label="Title"
        value={page.title}
        error={errors['title']}
        onChange={(event) => setPage({ ...page, title: event.target.value })}
      />
      <TextArea
        label="Introduction"
        placeholder="Optional"
        value={page.description}
        error={errors['description']}
        onChange={(event) => setPage({ ...page, description: event.target.value })}
      />
      <FormMessage text={message} />
      <Button type="submit" look="primary" busy={busy} className="justify-self-start">
        Save status page
      </Button>
    </form>
  )
}

function PasswordForm() {
  const { session } = useSession()
  const [currentPassword, setCurrent] = useState('')
  const [newPassword, setNew] = useState('')
  const { errors, message, busy, submit } = useForm(async () => {
    await request('POST', '/api/password', { currentPassword, newPassword })
    setCurrent('')
    setNew('')
    showToast('Password changed. Other sessions were signed out')
  })
  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      <input hidden name="username" autoComplete="username" value={session?.username ?? ''} readOnly />
      <TextField
        label="Current password"
        type="password"
        autoComplete="current-password"
        value={currentPassword}
        error={errors['currentPassword']}
        onChange={(event) => setCurrent(event.target.value)}
      />
      <TextField
        label="New password"
        type="password"
        autoComplete="new-password"
        hint="At least 12 characters."
        value={newPassword}
        error={errors['newPassword']}
        onChange={(event) => setNew(event.target.value)}
      />
      <FormMessage text={message} />
      <Button type="submit" busy={busy} className="justify-self-start">
        Change password
      </Button>
    </form>
  )
}

function NetworkPolicy({ networks }: { networks: string[] }) {
  return (
    <div className="grid gap-3 text-soft">
      <p className="flex items-start gap-2.5">
        <ShieldCheckIcon weight="duotone" className="mt-0.5 size-5 shrink-0 text-ok" />
        Public addresses are always allowed. Cloud metadata, link-local and reserved addresses are always refused.
      </p>
      {networks.length === 0 ? (
        <p>Private and loopback addresses are refused too, because no networks are allowed on this server.</p>
      ) : (
        <div>
          <p>These private networks are allowed:</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {networks.map((network) => (
              <li key={network} className="rounded-md bg-ink/7 px-2 py-0.5 font-mono text-sm text-ink">
                {network}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-sm text-faint">
        Set with <code className="font-mono wrap-anywhere">LUMENBOARD_ALLOW_NETWORKS</code> when the server starts, so a
        stolen session cannot change it.
      </p>
    </div>
  )
}

export function SettingsPage() {
  const { data, error, retry } = useQuery<SettingsView>('/api/settings')
  useTitle('Settings on Lumenboard')
  if (!data) {
    return (
      <Below>
        <Panel>{error ? <LoadFailure error={error} retry={retry} /> : <LoadingRows />}</Panel>
      </Below>
    )
  }
  return (
    <>
      <Sky title="Settings" />
      <Below>
        <div>
        <Section title="Status page" about="What visitors see. Choose which monitors appear in each monitor's own settings.">
          <StatusPageForm initial={data.statusPage} />
        </Section>
        <Section title="Appearance" about="Saved in this browser.">
          <ThemeSwitch />
        </Section>
        <Section title="Network policy" about="Where checks and webhooks may connect.">
          <NetworkPolicy networks={data.allowedNetworks} />
        </Section>
        <Section title="Password" about="Changing it signs out every other session.">
          <PasswordForm />
        </Section>
        <Section title="History" about="How long data is kept.">
          <p className="text-soft">
            Individual checks are kept for {data.retentionDays} days. Daily totals and incidents are kept until you delete
            the monitor.
          </p>
        </Section>
        </div>
      </Below>
    </>
  )
}
