import type { ReactNode } from 'react'

interface TooltipProps {
  x: number
  width: number
  children: ReactNode
}

export function ChartTooltip({ x, width, children }: TooltipProps) {
  const half = Math.min(100, width / 2)
  const left = Math.min(Math.max(x, half), width - half)
  return (
    <div
      style={{ left }}
      className="pointer-events-none absolute bottom-full z-20 mb-2 w-max max-w-56 -translate-x-1/2 rounded-control border border-line bg-panel px-3 py-2 text-sm shadow-float"
    >
      {children}
    </div>
  )
}
