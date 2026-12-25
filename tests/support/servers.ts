import http, { type RequestListener } from 'node:http'
import net, { type AddressInfo, type Server } from 'node:net'
import tls from 'node:tls'
import type { CertificatePair } from './certificate.ts'

export interface LocalServer {
  port: number
  close: () => Promise<void>
}

async function listen(server: Server): Promise<LocalServer> {
  const sockets = new Set<net.Socket>()
  server.on('connection', (socket: net.Socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        for (const socket of sockets) socket.destroy()
      }),
  }
}

export const startHttp = (listener: RequestListener) => listen(http.createServer(listener))

export const startTcp = () => listen(net.createServer((socket) => socket.on('error', () => socket.destroy())))

export const startTls = (pair: CertificatePair) =>
  listen(tls.createServer(pair, (socket) => socket.on('error', () => socket.destroy())))

export async function waitFor(ready: () => boolean | Promise<boolean>, timeoutMs = 8_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error('Condition was not met in time')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}
