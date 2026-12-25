import { useState, type FormEvent } from 'react'
import { LockKeyIcon, SignInIcon, SparkleIcon } from '@phosphor-icons/react'
import type { SessionView } from '../../../shared/types.ts'
import { request, toRequestError, type RequestError } from '../lib/api.ts'
import { formatDuration } from '../lib/format.ts'
import { useNow, useTitle } from '../lib/hooks.ts'
import { useSession } from '../lib/session.tsx'
import { letterPanes, WindowMark } from '../ui/brand.tsx'
import { Button } from '../ui/button.tsx'
import { TextField } from '../ui/form.tsx'
import { NightBackdrop, Town } from '../ui/sky.tsx'

const minimumPassword = 12
const street = Array.from({ length: 5 }, (_, index) => ({ id: index + 1, name: 'A house', status: 'up' as const }))

function panesFor(username: string, password: string, repeated: string): number {
  const named = username.trim() === '' ? 0 : 1
  const strength = Math.min(2, Math.floor((password.length / minimumPassword) * 2))
  const confirmed = password.length >= minimumPassword && password === repeated ? 1 : 0
  return named + strength + confirmed
}

function Failure({ error, failedAt }: { error: RequestError; failedAt: number }) {
  const now = useNow()
  const wait = (error.retryAfterSeconds ?? 0) * 1000 - (now - failedAt)
  if (error.retryAfterSeconds !== undefined && wait <= 0) return null
  return (
    <p role="alert" className="rounded-control bg-bad-wash px-3 py-2 text-sm text-bad-ink">
      {error.message}
      {wait > 0 && `. Try again in ${formatDuration(wait + 999)}`}
    </p>
  )
}

export function EntryPage({ session }: { session: SessionView }) {
  const setup = session.setupRequired
  const { adopt } = useSession()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [repeated, setRepeated] = useState('')
  const [setupCode, setSetupCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [failure, setFailure] = useState<{ error: RequestError; at: number } | null>(null)
  const mismatch = setup && (submitted || repeated !== '') && repeated !== password
  useTitle(setup ? 'Set up Lumenboard' : 'Sign in to Lumenboard')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSubmitted(true)
    if (setup && password !== repeated) return
    setBusy(true)
    try {
      const body = setup ? { username, password, setupCode } : { username, password }
      adopt(await request<SessionView>('POST', setup ? '/api/setup' : '/api/login', body))
    } catch (error) {
      setFailure({ error: toRequestError(error), at: Date.now() })
      setBusy(false)
    }
  }

  const fields = failure?.error.fields ?? {}
  return (
    <main className="relative grid min-h-dvh grid-rows-[1fr_auto]">
      <NightBackdrop />
      <div className="relative grid place-items-center px-4 py-8">
        <form
          onSubmit={submit}
          noValidate
          className="grid w-full max-w-md animate-rise gap-5 rounded-t-[200px] rounded-b-panel bg-panel px-7 pt-12 pb-8 shadow-float sm:px-11"
        >
          <WindowMark lit={setup ? panesFor(username, password, repeated) : letterPanes} className="mx-auto size-24" />
          <div className="text-center">
            <h1 className="font-display text-3xl">{setup ? 'Create your account' : 'Sign in'}</h1>
            <p className="mt-1.5 text-soft">
              {setup
                ? 'This is the only account on this server. It can see and change everything.'
                : 'Pick up where the board left off.'}
            </p>
          </div>
          {failure && Object.keys(fields).length === 0 && <Failure error={failure.error} failedAt={failure.at} />}
          {session.setupCodeRequired && (
            <TextField
              label="Setup code"
              hint="Shown in the terminal where the server is running."
              autoComplete="off"
              value={setupCode}
              error={fields['setupCode']}
              onChange={(event) => setSetupCode(event.target.value)}
            />
          )}
          <TextField
            label="Username"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoFocus
            required
            value={username}
            error={fields['username']}
            onChange={(event) => setUsername(event.target.value)}
          />
          <TextField
            label="Password"
            name="password"
            type="password"
            autoComplete={setup ? 'new-password' : 'current-password'}
            required
            value={password}
            hint={setup ? `At least ${minimumPassword} characters. A short sentence works well.` : undefined}
            error={fields['password']}
            onChange={(event) => setPassword(event.target.value)}
          />
          {setup && (
            <TextField
              label="Repeat password"
              name="repeated"
              type="password"
              autoComplete="new-password"
              required
              value={repeated}
              error={mismatch ? 'The two passwords do not match' : undefined}
              onChange={(event) => setRepeated(event.target.value)}
            />
          )}
          <Button type="submit" look="primary" busy={busy}>
            {setup ? <SparkleIcon weight="duotone" className="size-5" /> : <SignInIcon weight="duotone" className="size-5" />}
            {busy ? 'One moment' : setup ? 'Create account' : 'Sign in'}
          </Button>
          <p className="flex items-start gap-2 text-sm text-faint">
            <LockKeyIcon weight="duotone" className="mt-0.5 size-4 shrink-0" />
            {setup
              ? 'Your password is stored as a salted scrypt hash in the local database.'
              : 'Forgot it? Run "npm run reset-account" on the server. Your monitors are kept.'}
          </p>
        </form>
      </div>
      <div className="relative">
        <Town residents={street} label="A street at night" />
      </div>
    </main>
  )
}
