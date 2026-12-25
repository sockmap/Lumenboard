import type { IncidentEvent } from '../../../shared/types.ts'

export interface TimelineEntry extends IncidentEvent {
  publicMessage: string | null
}

export function mergeTimeline(events: IncidentEvent[]): TimelineEntry[] {
  const entries: TimelineEntry[] = []
  for (const event of events) {
    const previous = entries.at(-1)
    const isTwin =
      event.kind !== 'note' &&
      event.isPublic &&
      previous !== undefined &&
      !previous.isPublic &&
      previous.kind === event.kind &&
      previous.at === event.at
    if (isTwin) previous.publicMessage = event.message
    else entries.push({ ...event, publicMessage: null })
  }
  return entries
}
