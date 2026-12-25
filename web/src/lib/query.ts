import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { request, toRequestError, type RequestError } from './api.ts'

interface Entry {
  data: unknown
  error: RequestError | null
  stale: boolean
  loading: boolean
  listeners: Set<() => void>
}

export interface Query<T> {
  data: T | undefined
  error: RequestError | null
  retry: () => void
}

const entries = new Map<string, Entry>()

function entryFor(path: string): Entry {
  let entry = entries.get(path)
  if (!entry) {
    entry = { data: undefined, error: null, stale: true, loading: false, listeners: new Set() }
    entries.set(path, entry)
  }
  return entry
}

function change(path: string, next: Partial<Entry>): void {
  const entry = { ...entryFor(path), ...next }
  entries.set(path, entry)
  for (const listener of entry.listeners) listener()
}

async function load(path: string): Promise<void> {
  if (entryFor(path).loading) return
  change(path, { loading: true, stale: false })
  try {
    const data = await request<unknown>('GET', path)
    change(path, { data, error: null, loading: false })
  } catch (error) {
    change(path, { error: toRequestError(error), loading: false })
  }
  const entry = entryFor(path)
  if (entry.stale && entry.listeners.size > 0) void load(path)
}

export function invalidate(prefix: string): void {
  for (const [path, entry] of entries) {
    if (!path.startsWith(prefix)) continue
    if (entry.listeners.size === 0) entries.delete(path)
    else {
      entry.stale = true
      void load(path)
    }
  }
}

export function clearQueries(): void {
  for (const [path, entry] of entries) if (entry.listeners.size === 0) entries.delete(path)
}

export function useQuery<T>(path: string): Query<T> {
  const subscribe = useCallback(
    (listener: () => void) => {
      const { listeners } = entryFor(path)
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    [path],
  )
  const entry = useSyncExternalStore(subscribe, () => entryFor(path))
  useEffect(() => {
    if (entryFor(path).stale) void load(path)
  }, [path])
  const retry = useCallback(() => void load(path), [path])
  return { data: entry.data as T | undefined, error: entry.error, retry }
}
