import type { ReactNode } from 'react'
import type { MonitorStatus } from '../../../shared/types.ts'
import { useWidth } from '../lib/hooks.ts'
import { layOutTown, townHeight, type House, type Resident } from '../lib/town.ts'
import { cx } from './cx.ts'

const stars = [
  [6, 18, 1.2],
  [13, 52, 0.8],
  [21, 12, 0.9],
  [29, 38, 0.7],
  [38, 9, 1.1],
  [47, 26, 0.7],
  [58, 14, 0.9],
  [67, 44, 0.8],
  [74, 10, 1.3],
  [83, 34, 0.8],
  [90, 16, 0.9],
  [96, 50, 1.1],
] as const

const paneFills: Record<MonitorStatus, string> = {
  up: 'fill-[#ffc452]',
  degraded: 'fill-[#8f78cf]',
  down: 'fill-[#1b1435] stroke-[#ff7d86]',
  pending: 'fill-[#4a3d7a]',
  paused: 'fill-[#33295c]',
}

function Stars() {
  return (
    <svg aria-hidden="true" className="absolute inset-0 size-full">
      {stars.map(([x, y, radius]) => (
        <circle key={x} cx={`${x}%`} cy={`${y}%`} r={radius} className="fill-[#efe4ff]/70" />
      ))}
    </svg>
  )
}

function Roof({ house }: { house: House }) {
  const { width, roof } = house
  if (roof === 'flat') return <path d={`M-3 0h${width + 6}v5H-3zM${width - 16} 0v-12h8v12z`} />
  if (roof === 'tower') return <path d={`M0 0L${width / 2} -34L${width} 0z`} />
  return <path d={`M-5 1L${width / 2} -20L${width + 5} 1z`} />
}

function HouseShape({ house }: { house: House }) {
  const { resident, width, height, windows, roof } = house
  const roofTop = { flat: 14, gable: 26, tower: 40 }[roof]
  return (
    <g transform={`translate(${house.x.toFixed(1)} ${townHeight - 14 - height})`} className="fill-[#1b1435]">
      <title>{resident.name}</title>
      <Roof house={house} />
      <rect width={width} height={height + 14} />
      {windows.map((pane) => (
        <path
          key={`${pane.x}-${pane.y}`}
          d={`M${pane.x} ${pane.y + 14}v-9a5 5 0 0 1 10 0v9z`}
          className={cx('transition-[fill] duration-700', paneFills[resident.status])}
        />
      ))}
      {resident.status === 'down' && (
        <path d={`M${width / 2} ${-roofTop - 10}l6 6l-6 6l-6 -6z`} className="animate-pulse fill-[#ff7d86]" />
      )}
    </g>
  )
}

export function Town({ residents, label }: { residents: Resident[]; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  return (
    <div ref={ref} role="img" aria-label={label} className="relative w-full overflow-hidden">
      <svg width={width} height={townHeight} aria-hidden="true" className="block">
        <path
          d={`M0 ${townHeight}V120Q${width * 0.18} 78 ${width * 0.42} 118T${width} 96V${townHeight}z`}
          className="fill-[#3a2456]/80"
        />
        {layOutTown(residents, width - 24).map((house) => (
          <g key={house.resident.id} transform="translate(12 0)">
            <HouseShape house={house} />
          </g>
        ))}
        <rect y={townHeight - 14} width={width} height={14} className="fill-[#1b1435]" />
      </svg>
    </div>
  )
}

export function NightBackdrop({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cx('absolute inset-0 overflow-hidden bg-night', className)}>
      <Stars />
    </div>
  )
}

interface SkyProps {
  title: ReactNode
  above?: ReactNode
  scene?: ReactNode
  children?: ReactNode
}

export function Sky({ title, above, scene, children }: SkyProps) {
  return (
    <div data-theme="dark" className="relative text-ink">
      <NightBackdrop />
      <div className="relative">
        <div className="mx-auto grid max-w-4xl justify-items-center gap-3 px-4 pt-8 pb-10 text-center sm:px-6 sm:pt-12">
          {above}
          <h1 className="max-w-full font-display text-4xl leading-tight wrap-break-word sm:text-5xl">{title}</h1>
          {children}
        </div>
        {scene}
      </div>
    </div>
  )
}

export function Below({ children }: { children: ReactNode }) {
  return <div className="mx-auto grid max-w-6xl animate-rise gap-8 px-4 pt-8 sm:px-6">{children}</div>
}
