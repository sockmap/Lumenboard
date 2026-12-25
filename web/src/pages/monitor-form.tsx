import { useState, type FormEvent } from 'react'
import { CertificateIcon, GlobeHemisphereWestIcon, PlugIcon, type Icon } from '@phosphor-icons/react'
import type { MonitorConfig, MonitorKind, MonitorSummary } from '../../../shared/types.ts'
import { request, toRequestError } from '../lib/api.ts'
import { invalidate } from '../lib/query.ts'
import { Button } from '../ui/button.tsx'
import { Dialog } from '../ui/dialog.tsx'
import { FormMessage, SelectField, TextField, Toggle } from '../ui/form.tsx'
import { showToast } from '../ui/toast.tsx'

const defaults: MonitorConfig = {
  name: '',
  kind: 'http',
  target: '',
  port: 443,
  method: 'GET',
  expectedStatus: '200-299',
  keyword: '',
  followRedirects: true,
  verifyCertificate: true,
  warnDays: 14,
  slowMs: 0,
  intervalSeconds: 60,
  timeoutMs: 10_000,
  retries: 1,
  failureThreshold: 2,
  recoveryThreshold: 2,
  isPublic: false,
}

const kinds: { value: MonitorKind; title: string; detail: string; icon: Icon }[] = [
  { value: 'http', title: 'Website or API', detail: 'Status code and text', icon: GlobeHemisphereWestIcon },
  { value: 'tcp', title: 'TCP port', detail: 'Accepts connections', icon: PlugIcon },
  { value: 'tls', title: 'Certificate', detail: 'Days until expiry', icon: CertificateIcon },
]

const advancedFields = ['failureThreshold', 'recoveryThreshold', 'retries', 'timeoutMs', 'method']

type NumberKey =
  | 'port'
  | 'warnDays'
  | 'slowMs'
  | 'intervalSeconds'
  | 'timeoutMs'
  | 'retries'
  | 'failureThreshold'
  | 'recoveryThreshold'

interface NumberFieldProps {
  label: string
  suffix?: string
  hint?: string
  value: number
  error: string | undefined
  onChange: (value: number) => void
}

function NumberField({ value, onChange, ...rest }: NumberFieldProps) {
  const [text, setText] = useState(String(value))
  return (
    <TextField
      {...rest}
      inputMode="numeric"
      value={text}
      onChange={(event) => {
        const digits = event.target.value.replace(/\D/g, '')
        setText(digits)
        onChange(digits === '' ? -1 : Number(digits))
      }}
    />
  )
}

interface MonitorFormProps {
  monitor?: MonitorSummary
  onClose: () => void
}

export function MonitorForm({ monitor, onClose }: MonitorFormProps) {
  const [config, setConfig] = useState<MonitorConfig>(() =>
    monitor ? { ...monitor.config, port: monitor.config.port || defaults.port } : defaults,
  )
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const set = (change: Partial<MonitorConfig>) => setConfig((current) => ({ ...current, ...change }))
  const number = (key: NumberKey) => ({
    value: config[key],
    error: errors[key],
    onChange: (value: number) => set({ [key]: value }),
  })
  const isHttp = config.kind === 'http'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      const path = monitor ? `/api/monitors/${monitor.id}` : '/api/monitors'
      const saved = await request<MonitorSummary>(monitor ? 'PUT' : 'POST', path, config)
      invalidate('/api/monitors')
      showToast(monitor ? `${saved.config.name} updated` : `${saved.config.name} is on the board`)
      onClose()
    } catch (error) {
      const failure = toRequestError(error)
      setErrors(failure.fields)
      setMessage(failure.message)
      if (advancedFields.some((field) => failure.fields[field])) setAdvanced(true)
      setBusy(false)
    }
  }

  return (
    <Dialog wide title={monitor ? `Edit ${monitor.config.name}` : 'Add a monitor'} onClose={onClose}>
      <form onSubmit={submit} noValidate className="grid gap-6">
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">What should be watched?</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {kinds.map(({ value, title, detail, icon: IconGlyph }) => (
              <label
                key={value}
                className="relative flex cursor-pointer items-center gap-3 rounded-control border border-line p-3 transition-colors hover:border-edge has-checked:border-brand has-checked:bg-brand/8 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand"
              >
                <input
                  type="radio"
                  name="kind"
                  className="absolute inset-0 cursor-pointer opacity-0"
                  checked={config.kind === value}
                  onChange={() => set({ kind: value })}
                />
                <IconGlyph weight="duotone" className="size-6 shrink-0 text-brand" />
                <span>
                  <span className="block font-medium">{title}</span>
                  <span className="block text-sm text-faint">{detail}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <TextField
          label="Name"
          required
          placeholder="Checkout API"
          value={config.name}
          error={errors['name']}
          onChange={(event) => set({ name: event.target.value })}
        />

        <div className={isHttp ? '' : 'grid gap-4 sm:grid-cols-[1fr_9rem]'}>
          <TextField
            label={isHttp ? 'Address' : 'Host'}
            required
            autoCapitalize="none"
            spellCheck={false}
            className="font-mono"
            placeholder={isHttp ? 'https://example.com/health' : 'db.example.com'}
            value={config.target}
            error={errors['target']}
            onChange={(event) => set({ target: event.target.value })}
          />
          {!isHttp && <NumberField label="Port" {...number('port')} />}
        </div>

        {isHttp && (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Accepted status codes"
              className="font-mono"
              value={config.expectedStatus}
              error={errors['expectedStatus']}
              onChange={(event) => set({ expectedStatus: event.target.value })}
            />
            <TextField
              label="Text that must appear"
              placeholder="Optional"
              value={config.keyword}
              error={errors['keyword']}
              onChange={(event) => set({ keyword: event.target.value })}
            />
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField label="Check every" suffix="seconds" {...number('intervalSeconds')} />
          {config.kind === 'tls' ? (
            <NumberField key="warnDays" label="Warn before expiry" suffix="days" {...number('warnDays')} />
          ) : (
            <NumberField
              key="slowMs"
              label="Slower than"
              suffix="ms"
              hint="Counts as degraded. 0 turns this off."
              {...number('slowMs')}
            />
          )}
        </div>

        <Toggle
          label="Show on the status page"
          hint="Visitors see the name and history, never the address."
          checked={config.isPublic}
          onChange={(isPublic) => set({ isPublic })}
        />

        <details
          open={advanced}
          onToggle={(event) => setAdvanced(event.currentTarget.open)}
          className="rounded-control border border-line"
        >
          <summary className="rounded-control px-4 py-3 text-sm font-medium">Retries, thresholds and connection</summary>
          <div className="grid gap-5 border-t border-line p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField label="Open an incident after" suffix="failures" {...number('failureThreshold')} />
              <NumberField label="Resolve it after" suffix="passes" {...number('recoveryThreshold')} />
              <NumberField label="Quick retries per check" {...number('retries')} />
              <NumberField label="Give up after" suffix="ms" {...number('timeoutMs')} />
              {isHttp && (
                <SelectField
                  label="Method"
                  value={config.method}
                  onChange={(event) => set({ method: event.target.value === 'HEAD' ? 'HEAD' : 'GET' })}
                >
                  <option>GET</option>
                  <option>HEAD</option>
                </SelectField>
              )}
            </div>
            {isHttp && (
              <Toggle
                label="Follow redirects"
                checked={config.followRedirects}
                onChange={(followRedirects) => set({ followRedirects })}
              />
            )}
            {config.kind !== 'tcp' && (
              <Toggle
                label="Require a trusted certificate"
                hint="Turn off for self-signed certificates on your own network."
                checked={config.verifyCertificate}
                onChange={(verifyCertificate) => set({ verifyCertificate })}
              />
            )}
          </div>
        </details>

        <FormMessage text={message} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" look="primary" busy={busy}>
            {monitor ? 'Save changes' : 'Add monitor'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
