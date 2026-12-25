import { useEffect, useState } from 'react'
import type { LiveMessage, Topic } from '../../../shared/types.ts'
import { invalidate } from './query.ts'

const affected: Record<Topic, string[]> = {
  monitors: ['/api/monitors'],
  incidents: ['/api/incidents', '/api/monitors'],
  webhooks: ['/api/webhooks'],
  settings: ['/api/settings'],
}

const settleMs = 200
const reconnectMs = 3_000

export type LiveState = 'connecting' | 'live' | 'lost'

interface LiveOptions {
  path: string
  onMessage: (data: string) => void
  onOpen: () => void
  onState: (state: LiveState) => void
}

function connect({ path, onMessage, onOpen, onState }: LiveOptions): () => void {
  let source: EventSource | undefined
  let timer: number | undefined
  const open = () => {
    source = new EventSource(path)
    source.onopen = () => {
      onState('live')
      onOpen()
    }
    source.onmessage = (event: MessageEvent<string>) => onMessage(event.data)
    source.onerror = () => {
      onState('lost')
      if (source?.readyState === EventSource.CLOSED) timer = window.setTimeout(open, reconnectMs)
    }
  }
  open()
  return () => {
    window.clearTimeout(timer)
    source?.close()
  }
}

export function useLiveBoard(): LiveState {
  const [state, setState] = useState<LiveState>('connecting')
  useEffect(() => {
    const waiting = new Set<string>()
    let timer: number | undefined
    const flush = () => {
      timer = undefined
      for (const prefix of waiting) invalidate(prefix)
      waiting.clear()
    }
    const disconnect = connect({
      path: '/api/events',
      onState: setState,
      onOpen: () => invalidate('/api/'),
      onMessage: (data) => {
        for (const prefix of affected[(JSON.parse(data) as LiveMessage).topic]) waiting.add(prefix)
        timer ??= window.setTimeout(flush, settleMs)
      },
    })
    return () => {
      window.clearTimeout(timer)
      disconnect()
    }
  }, [])
  return state
}

export function useLiveStatus(): LiveState {
  const [state, setState] = useState<LiveState>('connecting')
  useEffect(() => {
    const refresh = () => invalidate('/api/status')
    return connect({ path: '/api/status/events', onState: setState, onOpen: refresh, onMessage: refresh })
  }, [])
  return state
}
