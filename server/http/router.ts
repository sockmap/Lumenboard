import type { IncomingMessage, ServerResponse } from 'node:http'
import type { StoredSession } from '../store/accounts.ts'

export interface Context {
  request: IncomingMessage
  response: ServerResponse
  url: URL
  id: number
  session: StoredSession | null
  body: unknown
}

export interface MemberContext extends Context {
  session: StoredSession
}

export type Reply = { status?: number; value: unknown } | undefined

interface PublicRoute {
  access: 'public'
  handle: (context: Context) => Reply | Promise<Reply>
}

interface MemberRoute {
  access: 'member'
  handle: (context: MemberContext) => Reply | Promise<Reply>
}

export type Route = PublicRoute | MemberRoute

interface Entry {
  method: string
  segments: string[]
  route: Route
}

export type RouteMatch = { route: Route; id: number } | 'wrong-method' | null

function matchSegments(pattern: string[], actual: string[]): number | null {
  if (pattern.length !== actual.length) return null
  let id = 0
  for (const [index, expected] of pattern.entries()) {
    const segment = actual[index] ?? ''
    if (expected === ':id') {
      if (!/^[1-9]\d{0,14}$/.test(segment)) return null
      id = Number(segment)
    } else if (expected !== segment) return null
  }
  return id
}

export class Router {
  readonly #entries: Entry[] = []

  open(method: string, path: string, handle: PublicRoute['handle']): void {
    this.#entries.push({ method, segments: path.split('/'), route: { access: 'public', handle } })
  }

  member(method: string, path: string, handle: MemberRoute['handle']): void {
    this.#entries.push({ method, segments: path.split('/'), route: { access: 'member', handle } })
  }

  match(method: string, pathname: string): RouteMatch {
    const actual = pathname.split('/')
    let pathKnown = false
    for (const entry of this.#entries) {
      const id = matchSegments(entry.segments, actual)
      if (id === null) continue
      if (entry.method === method) return { route: entry.route, id }
      pathKnown = true
    }
    return pathKnown ? 'wrong-method' : null
  }
}
