import type { ApiError } from '../../../shared/types.ts'

export class RequestError extends Error {
  readonly status: number
  readonly fields: Record<string, string>
  readonly retryAfterSeconds: number | undefined

  constructor(status: number, body: ApiError) {
    super(body.error)
    this.name = 'RequestError'
    this.status = status
    this.fields = body.fields ?? {}
    this.retryAfterSeconds = body.retryAfterSeconds
  }
}

let csrfToken = ''
let onSignedOut: () => void = () => undefined

export function configureApi(token: string | null, signedOut: () => void): void {
  csrfToken = token ?? ''
  onSignedOut = signedOut
}

async function readBody(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown
  } catch {
    return { error: `The server answered with status ${response.status}` }
  }
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      method,
      headers: method === 'GET' ? {} : { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
      ...(method === 'POST' || method === 'PUT' ? { body: JSON.stringify(body ?? {}) } : {}),
    })
  } catch {
    throw new RequestError(0, { error: 'Lumenboard cannot be reached. Is the server running?' })
  }
  const value = await readBody(response)
  if (response.ok) return value as T
  if (response.status === 401 && path !== '/api/login') onSignedOut()
  throw new RequestError(response.status, value as ApiError)
}

export function toRequestError(error: unknown): RequestError {
  return error instanceof RequestError ? error : new RequestError(0, { error: 'Something unexpected went wrong' })
}
