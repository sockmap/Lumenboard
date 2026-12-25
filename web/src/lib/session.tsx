import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { SessionView } from '../../../shared/types.ts'
import { configureApi, request, toRequestError, type RequestError } from './api.ts'
import { clearQueries } from './query.ts'

interface SessionContext {
  session: SessionView | null
  error: RequestError | null
  adopt: (session: SessionView) => void
  refresh: () => Promise<void>
}

const Context = createContext<SessionContext | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionView | null>(null)
  const [error, setError] = useState<RequestError | null>(null)

  const adopt = useCallback((next: SessionView) => {
    configureApi(next.csrfToken, () => {
      clearQueries()
      setSession((current) => (current?.username ? { ...current, username: null, csrfToken: null } : current))
    })
    setError(null)
    setSession(next)
  }, [])

  const refresh = useCallback(async () => {
    try {
      adopt(await request<SessionView>('GET', '/api/session'))
    } catch (failure) {
      setError(toRequestError(failure))
    }
  }, [adopt])

  useEffect(() => {
    void refresh()
  }, [refresh])

  return <Context value={{ session, error, adopt, refresh }}>{children}</Context>
}

export function useSession(): SessionContext {
  const value = useContext(Context)
  if (!value) throw new Error('useSession needs a SessionProvider')
  return value
}
