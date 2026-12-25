import { useSyncExternalStore } from 'react'
import { CheckCircleIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { toRequestError } from '../lib/api.ts'

interface Toast {
  id: number
  tone: 'good' | 'bad'
  text: string
}

const visibleMs = 5_000
const listeners = new Set<() => void>()
let toasts: Toast[] = []
let nextId = 1

function replace(next: Toast[]): void {
  toasts = next
  for (const listener of listeners) listener()
}

export function showToast(text: string, tone: Toast['tone'] = 'good'): void {
  const id = nextId
  nextId += 1
  replace([...toasts.slice(-2), { id, tone, text }])
  window.setTimeout(() => replace(toasts.filter((toast) => toast.id !== id)), visibleMs)
}

export function showFailure(error: unknown): void {
  showToast(toRequestError(error).message, 'bad')
}

export function Toaster() {
  const shown = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => toasts,
  )
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 bottom-20 z-50 grid justify-items-center gap-2 sm:bottom-6"
    >
      {shown.map((toast) => (
        <div
          key={toast.id}
          className="flex max-w-md animate-rise items-center gap-2.5 rounded-control border border-line bg-panel px-4 py-3 text-sm shadow-float"
        >
          {toast.tone === 'good' ? (
            <CheckCircleIcon weight="duotone" className="size-5 shrink-0 text-ok" />
          ) : (
            <WarningCircleIcon weight="duotone" className="size-5 shrink-0 text-bad" />
          )}
          {toast.text}
        </div>
      ))}
    </div>
  )
}
