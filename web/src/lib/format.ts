const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

export function formatUptime(ratio: number | null): string {
  if (ratio === null) return 'No data'
  const percent = Math.floor(ratio * 10_000 + 1e-6) / 100
  return `${percent.toFixed(percent === 100 ? 0 : 2)}%`
}

export function formatLatency(value: number | null): string {
  if (value === null) return '–'
  if (value < 1) return '<1 ms'
  if (value < 1000) return `${Math.round(value)} ms`
  return `${(value / 1000).toFixed(value < 10_000 ? 2 : 1)} s`
}

export function formatDuration(milliseconds: number): string {
  const total = Math.max(0, milliseconds)
  if (total < minute) return `${Math.floor(total / 1000)} s`
  if (total < hour) return `${Math.floor(total / minute)} min`
  if (total < day) return joinParts(Math.floor(total / hour), 'h', Math.floor((total % hour) / minute), 'min')
  return joinParts(Math.floor(total / day), 'd', Math.floor((total % day) / hour), 'h')
}

function joinParts(major: number, majorUnit: string, minor: number, minorUnit: string): string {
  return minor === 0 ? `${major} ${majorUnit}` : `${major} ${majorUnit} ${minor} ${minorUnit}`
}

export function formatAgo(at: number, now: number): string {
  return now - at < 1500 ? 'just now' : `${formatDuration(now - at)} ago`
}

export function formatInterval(seconds: number): string {
  if (seconds % 3600 === 0) return seconds === 3600 ? 'hour' : `${seconds / 3600} hours`
  if (seconds % 60 === 0) return seconds === 60 ? 'minute' : `${seconds / 60} minutes`
  return `${seconds} seconds`
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}

const timeOnly = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
const timeWithSeconds = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const dayMonth = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const utcDayMonth = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })

export const formatTime = (at: number) => timeOnly.format(at)
export const formatDate = (at: number) => dayMonth.format(at)
export const formatDay = (value: string) => utcDayMonth.format(Date.parse(value))
export function formatClock(at: number, now: number): string {
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString()
  return sameDay ? timeWithSeconds.format(at) : formatMoment(at)
}

export const formatMoment = (at: number) => `${dayMonth.format(at)}, ${timeWithSeconds.format(at)}`

export function formatWindow(start: number, width: number): string {
  if (width >= hour) return `${formatDate(start)}, ${formatTime(start)} to ${formatTime(start + width)}`
  return `${formatTime(start)} to ${formatTime(start + width)}`
}
