import type { MonitorStatus } from '../../../shared/types.ts'

export interface Resident {
  id: number
  name: string
  status: MonitorStatus
}

export interface House {
  resident: Resident
  x: number
  width: number
  height: number
  roof: 'gable' | 'flat' | 'tower'
  windows: { x: number; y: number }[]
}

const roofs = ['gable', 'flat', 'gable', 'tower'] as const
const gap = 12
const paneWidth = 10
const columnStep = 19
const rowStep = 24
const urgency: Record<MonitorStatus, number> = { down: 0, degraded: 1, pending: 2, up: 3, paused: 4 }

export const townHeight = 170

function buildHouse(resident: Resident): House {
  const seed = (resident.id * 2_654_435_761) >>> 0
  const columns = 2 + (seed % 2)
  const rows = 2 + ((seed >>> 3) % 3)
  const width = columns * columnStep + 11
  const height = rows * rowStep + 12
  const inset = (width - (columns - 1) * columnStep - paneWidth) / 2
  const windows = Array.from({ length: columns * rows }, (_, index) => ({
    x: inset + (index % columns) * columnStep,
    y: 11 + Math.floor(index / columns) * rowStep,
  }))
  return { resident, x: 0, width, height, roof: roofs[(seed >>> 6) % roofs.length] ?? 'gable', windows }
}

function chooseHouses(residents: Resident[], width: number): House[] {
  const byUrgency = residents.toSorted(
    (left, right) => urgency[left.status] - urgency[right.status] || left.id - right.id,
  )
  const chosen: House[] = []
  let used = -gap
  for (const house of byUrgency.map(buildHouse)) {
    if (used + gap + house.width > width) break
    chosen.push(house)
    used += gap + house.width
  }
  return chosen.toSorted((left, right) => left.resident.id - right.resident.id)
}

export function layOutTown(residents: Resident[], width: number): House[] {
  const chosen = chooseHouses(residents, width)
  const total = chosen.reduce((sum, house) => sum + house.width + gap, -gap)
  let x = (width - total) / 2
  return chosen.map((house) => {
    const placed = { ...house, x }
    x += house.width + gap
    return placed
  })
}
