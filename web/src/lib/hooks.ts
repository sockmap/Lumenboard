import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'

const tickListeners = new Set<() => void>()
let currentTick = Date.now()
let tickTimer: number | undefined

function subscribeToClock(listener: () => void): () => void {
  tickListeners.add(listener)
  tickTimer ??= window.setInterval(() => {
    currentTick = Date.now()
    for (const notify of tickListeners) notify()
  }, 1000)
  return () => {
    tickListeners.delete(listener)
    if (tickListeners.size > 0) return
    window.clearInterval(tickTimer)
    tickTimer = undefined
  }
}

export function useNow(): number {
  return useSyncExternalStore(subscribeToClock, () => currentTick)
}

export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    setWidth(element.clientWidth)
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

export function useTitle(title: string): void {
  useEffect(() => {
    document.title = title
  }, [title])
}

export function useStored<T extends string>(key: string, options: readonly T[]): [T | null, (value: T) => void] {
  const [value, setValue] = useState<T | null>(() => {
    const saved = localStorage.getItem(key)
    return options.find((option) => option === saved) ?? null
  })
  const store = (next: T) => {
    localStorage.setItem(key, next)
    setValue(next)
  }
  return [value, store]
}
