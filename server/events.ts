import type { LiveMessage, Topic } from '../shared/types.ts'

type Listener = (message: LiveMessage) => void

export class EventBus {
  readonly #listeners = new Set<Listener>()

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  publish(topic: Topic, id: number | null = null): void {
    for (const listener of this.#listeners) listener({ topic, id })
  }
}
