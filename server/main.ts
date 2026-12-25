import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { App } from './app.ts'
import { loadConfig, type Config } from './config.ts'
import { AccountStore } from './store/accounts.ts'
import { Database } from './store/database.ts'

const usage = `Lumenboard

Usage:
  main.js                 start the server
  main.js reset-account   remove the account and every session, keep all monitors
`

function findWebRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [join(here, '..', '..', 'web'), join(here, '..', 'dist', 'web')]
  return candidates.find((path) => existsSync(join(path, 'index.html'))) ?? join(here, '..', 'dist', 'web')
}

function resetAccount(config: Config): void {
  if (!existsSync(config.dataFile)) throw new Error(`No database at ${config.dataFile}`)
  const db = new Database(config.dataFile)
  new AccountStore(db).reset()
  db.close()
  process.stdout.write('Account removed. Open Lumenboard to create a new one.\n')
}

function printWelcome(config: Config, setupRequired: boolean): void {
  const lines = [`Lumenboard is running at ${config.address}`, `Data file: ${config.dataFile}`]
  const networks = config.allowedNetworks.join(', ') || 'none, only public addresses can be monitored'
  lines.push(`Allowed private networks: ${networks}`)
  if (setupRequired && config.setupCode) lines.push(`First-run setup code: ${config.setupCode}`)
  process.stdout.write(`${lines.join('\n')}\n`)
}

function reportFault(error: unknown): void {
  const reason = error instanceof Error ? (error.stack ?? error.message) : String(error)
  process.stderr.write(`${new Date().toISOString()} fault ${reason}\n`)
}

async function serve(config: Config): Promise<void> {
  const app = new App(config, { onFault: reportFault })
  await app.start()
  printWelcome(config, app.setupRequired)
  const stop = () => {
    setTimeout(() => process.exit(1), 15_000).unref()
    void app.stop().then(() => process.exit(0))
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

async function main(): Promise<void> {
  const [command, extra] = process.argv.slice(2)
  if (command === '--help' || command === '-h') {
    process.stdout.write(usage)
    return
  }
  if (extra !== undefined || (command !== undefined && command !== 'reset-account')) {
    process.stderr.write(usage)
    process.exitCode = 2
    return
  }
  const config = loadConfig(process.env, findWebRoot())
  if (command === 'reset-account') resetAccount(config)
  else await serve(config)
}

try {
  await main()
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
}
