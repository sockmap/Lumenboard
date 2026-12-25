import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ApiError } from '../../shared/types.ts'
import { HttpError } from '../errors.ts'

const maxBodyBytes = 64 * 1024

export async function readJson(request: IncomingMessage): Promise<unknown> {
  const type = (request.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase()
  if (type !== 'application/json') throw new HttpError(415, 'Send the request as application/json')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = chunk as Buffer
    size += buffer.length
    if (size > maxBodyBytes) throw new HttpError(413, 'Request is too large')
    chunks.push(buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw new HttpError(400, 'Request is not valid JSON')
  }
}

export function sendJson(response: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  response.end(body)
}

export function sendError(response: ServerResponse, error: unknown): void {
  const known = error instanceof HttpError ? error : new HttpError(500, 'Something went wrong on the server')
  const body: ApiError = { error: known.message }
  if (known.fields) body.fields = known.fields
  if (known.retryAfterSeconds !== undefined) {
    body.retryAfterSeconds = known.retryAfterSeconds
    response.setHeader('retry-after', String(known.retryAfterSeconds))
  }
  if (known.status === 413) response.setHeader('connection', 'close')
  sendJson(response, known.status, body)
}

export function readCookie(request: IncomingMessage, name: string): string | null {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const separator = part.indexOf('=')
    if (separator > 0 && part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim()
  }
  return null
}
