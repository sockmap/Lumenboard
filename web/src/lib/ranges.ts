import type { Range } from '../../../shared/types.ts'

export const youngMs = 2 * 60 * 60_000

export const rangeOptions = [
  { value: '1h', label: '1 h' },
  { value: '24h', label: '24 h' },
  { value: '7d', label: '7 d' },
  { value: '30d', label: '30 d' },
] as const satisfies { value: Range; label: string }[]

export const ranges: readonly Range[] = rangeOptions.map((option) => option.value)

export const rangeStarts: Record<Range, string> = {
  '1h': '1 hour ago',
  '24h': '24 hours ago',
  '7d': '7 days ago',
  '30d': '30 days ago',
}
