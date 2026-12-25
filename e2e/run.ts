import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { selfSigned } from '../tests/support/certificate.ts'
import { startHttp, startTls, waitFor } from '../tests/support/servers.ts'
import { verifySignature } from '../server/webhooks.ts'

const port = 41720
const origin = `http://127.0.0.1:${port}`
const root = join(import.meta.dirname, '..')
const output = join(import.meta.dirname, 'output')
const folder = mkdtempSync(join(tmpdir(), 'lumenboard-e2e-'))
const password = 'lanterns over the harbour'
const dayMs = 86_400_000

const problems: string[] = []
const state = { healthy: true, hookFailures: 1 }
const received: { signature: string; body: string }[] = []

function say(text: string): void {
  process.stdout.write(`ok  ${text}\n`)
}

function startServer(): ChildProcess {
  return spawn(process.execPath, [join(root, 'dist', 'app', 'server', 'main.js')], {
    cwd: folder,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env,
      LUMENBOARD_PORT: String(port),
      LUMENBOARD_DATA: join(folder, 'board.db'),
      LUMENBOARD_ALLOW_NETWORKS: '127.0.0.0/8',
      LUMENBOARD_RETRY_DELAY_MS: '200',
      LUMENBOARD_WEBHOOK_RETRY_MS: '1000,1000',
    },
  })
}

async function isAnswering(): Promise<boolean> {
  try {
    return (await fetch(`${origin}/healthz`)).ok
  } catch {
    return false
  }
}

async function stopServer(server: ChildProcess): Promise<void> {
  const closed = new Promise((resolve) => server.once('exit', resolve))
  server.kill()
  await closed
}

function watch(page: Page): void {
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') problems.push(`console: ${message.text()}`)
  })
}

async function shoot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(400)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert.ok(overflow <= 0, `${name} scrolls sideways by ${overflow}px`)
  await page.screenshot({ path: join(output, `${name}.png`), fullPage: true })
}

async function forgiveExpectedFailure(work: () => Promise<void>, status: number): Promise<void> {
  const before = problems.length
  await work()
  const added = problems.splice(before)
  problems.push(...added.filter((problem) => !problem.includes(`status of ${status}`)))
}

async function setUp(page: Page): Promise<void> {
  await page.goto(origin)
  await page.getByRole('heading', { name: 'Create your account' }).waitFor()
  await page.getByLabel('Username').fill('keeper')
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByLabel('Repeat password').fill('something else')
  await page.getByText('The two passwords do not match').waitFor()
  await page.getByLabel('Repeat password').fill(password)
  await shoot(page, '01-setup-light')
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('heading', { name: 'The board is dark' }).waitFor()
  await shoot(page, '02-empty-light')
  say('first run creates the account and opens an empty board')
}

async function signOutAndIn(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('heading', { name: 'Sign in' }).waitFor()
  await page.getByLabel('Username').fill('keeper')
  await page.getByLabel('Password').fill('wrong password')
  await forgiveExpectedFailure(async () => {
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByText('Username or password is wrong').waitFor()
  }, 401)
  await shoot(page, '03-login-light')
  await page.getByLabel('Password').fill(password)
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: 'The board is dark' }).waitFor()
  say('sign out, a refused login and a good login')
}

async function addWebhook(page: Page, hookPort: number): Promise<string> {
  await page.getByRole('link', { name: 'Webhooks' }).click()
  await page.getByRole('button', { name: 'Add webhook' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name', { exact: true }).fill('On-call channel')
  await dialog.getByLabel('Address').fill(`http://127.0.0.1:${hookPort}/hooks/lumenboard`)
  await dialog.getByRole('button', { name: 'Add webhook' }).click()
  await page.getByRole('heading', { name: 'On-call channel' }).waitFor()
  await page.getByRole('button', { name: 'Send test' }).click()
  await page.getByText('Waiting after 1 attempt. Endpoint answered HTTP 500').waitFor()
  await page.getByText('Delivered after 2 attempts').waitFor()
  await page.getByRole('button', { name: 'Show the secret' }).click()
  const secret = await page.locator('code').innerText()
  await page.getByRole('button', { name: 'Hide the secret' }).click()
  say('webhook test fails once, retries and is delivered')
  return secret
}

async function addMonitors(page: Page, sitePort: number, tlsPort: number): Promise<void> {
  await page.getByRole('link', { name: 'Board', exact: true }).click()
  await page.getByRole('button', { name: 'Add your first monitor' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name', { exact: true }).fill('Metadata')
  await dialog.getByLabel('Address').fill('http://169.254.169.254/latest/meta-data/')
  await forgiveExpectedFailure(async () => {
    await dialog.getByRole('button', { name: 'Add monitor' }).click()
    await dialog.getByText('is in a reserved range that Lumenboard never contacts').waitFor()
  }, 422)
  await shoot(page, '04-blocked-target-light')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Add your first monitor')
  say('a metadata address is refused and escape returns focus')

  await page.keyboard.press('Enter')
  await dialog.getByLabel('Name', { exact: true }).fill('Checkout API')
  await dialog.getByLabel('Address').fill(`http://127.0.0.1:${sitePort}/health`)
  await dialog.getByLabel('Text that must appear').fill('ready')
  await dialog.getByLabel('Check every').fill('10')
  await dialog.getByRole('switch', { name: 'Show on the status page' }).click()
  await dialog.getByRole('button', { name: 'Add monitor' }).click()
  await page.getByRole('heading', { name: 'The light is on.' }).waitFor()

  await page.getByRole('button', { name: 'Add monitor' }).click()
  await dialog.getByRole('radio', { name: 'TCP port' }).click()
  await dialog.getByLabel('Name', { exact: true }).fill('Queue port')
  await dialog.getByLabel('Host').fill('127.0.0.1')
  await dialog.getByLabel('Port', { exact: true }).fill(String(sitePort))
  await dialog.getByRole('button', { name: 'Add monitor' }).click()
  await page.getByRole('heading', { name: 'All 2 lights are on.' }).waitFor()

  await page.getByRole('button', { name: 'Add monitor' }).click()
  await dialog.getByRole('radio', { name: 'Certificate' }).click()
  await dialog.getByLabel('Name', { exact: true }).fill('Edge certificate')
  await dialog.getByLabel('Host').fill('127.0.0.1')
  await dialog.getByLabel('Port', { exact: true }).fill(String(tlsPort))
  await dialog.getByText('Retries, thresholds and connection').click()
  await dialog.getByRole('switch', { name: 'Require a trusted certificate' }).click()
  await dialog.getByLabel('Open an incident after').fill('1')
  await dialog.getByRole('button', { name: 'Add monitor' }).click()
  await page.getByRole('heading', { name: 'Edge certificate is degraded.' }).waitFor()
  await page.getByText('Certificate expires in 6 days').waitFor()
  say('http, tcp and certificate monitors report their first results')
}

async function breakAndRecover(page: Page, visitor: Page): Promise<void> {
  await visitor.goto(`${origin}/status`)
  await visitor.getByText('Everything is up').waitFor()
  state.healthy = false
  await page.getByRole('heading', { name: 'Checkout API is down.' }).waitFor({ timeout: 40_000 })
  await visitor.getByText('Checkout API is down').waitFor()
  await shoot(page, '05-outage-light')
  say('the scheduler finds the outage and both open pages update on their own')

  await page.getByRole('link', { name: /^Incidents/ }).click()
  await page.getByRole('link', { name: 'Checkout API' }).click()
  await page.getByRole('heading', { name: /has been down for/ }).waitFor()
  await page.getByRole('button', { name: 'Acknowledge' }).click()
  await visitor.getByText('We are looking into it').waitFor()
  await page.getByLabel('Add to the timeline').fill('Disk is full on the primary')
  await page.getByRole('button', { name: 'Add note' }).click()
  await page.getByText('Disk is full on the primary').waitFor()
  await page.getByLabel('Add to the timeline').fill('A fix is rolling out now.')
  await page.getByRole('switch', { name: 'Post on the status page' }).click()
  await page.getByRole('button', { name: 'Post update' }).click()
  await visitor.getByText('A fix is rolling out now.').waitFor()
  assert.equal((await visitor.content()).includes('Disk is full'), false)
  say('acknowledge, a private note and a public update')

  state.healthy = true
  await page.getByRole('heading', { name: /was down for/ }).waitFor({ timeout: 40_000 })
  await visitor.getByText('Everything is up').waitFor()
  await visitor.getByText('This incident is resolved').waitFor()
  await shoot(page, '06-incident-light')
  await shoot(visitor, '07-status-light')
  say('recovery resolves the incident on every page')
}

async function tour(page: Page, name: string): Promise<void> {
  await page.goto(origin)
  await page.getByRole('heading', { name: 'Edge certificate is degraded.' }).waitFor()
  await shoot(page, `${name}-board`)
  await page.getByRole('link', { name: 'Checkout API' }).click()
  const chart = page.getByRole('img', { name: /Response time over/ })
  await chart.focus()
  await page.keyboard.press('ArrowLeft')
  await page.getByRole('img', { name: /median/ }).waitFor()
  await shoot(page, `${name}-monitor`)
  await page.getByText('Show as a table').click()
  await page.getByRole('columnheader', { name: '95th' }).waitFor()
  for (const [link, heading] of [['Incidents', 'open right now'], ['Webhooks', 'Webhooks'], ['Settings', 'Settings']] as const) {
    await page.getByRole('link', { name: new RegExp(`^${link}`) }).click()
    await page.getByRole('heading', { level: 1, name: new RegExp(heading) }).waitFor()
    await shoot(page, `${name}-${link.toLowerCase()}`)
  }
  await page.goto(`${origin}/status`)
  await page.getByText('Everything is up').waitFor()
  await shoot(page, `${name}-status`)
}

async function surviveRestart(page: Page, server: ChildProcess): Promise<ChildProcess> {
  await page.goto(origin)
  await page.getByText('Live', { exact: true }).waitFor()
  const before = problems.length
  await stopServer(server)
  await page.getByText('Reconnecting').waitFor()
  const next = startServer()
  await page.getByText('Live', { exact: true }).waitFor({ timeout: 20_000 })
  await page.getByRole('link', { name: 'Checkout API' }).waitFor()
  problems.splice(before)
  say('the page reconnects after a server restart with its session and data')
  return next
}

async function pauseAndDelete(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Queue port' }).click()
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.getByRole('button', { name: 'Resume' }).waitFor()
  await page.getByRole('button', { name: 'Delete monitor' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete monitor' }).click()
  await page.getByRole('link', { name: 'Checkout API' }).waitFor()
  assert.equal(await page.getByRole('link', { name: 'Queue port' }).count(), 0)
  say('pause and delete')
}

async function run(browser: Browser): Promise<void> {
  const site = await startHttp((_request, response) => {
    setTimeout(() => response.writeHead(state.healthy ? 200 : 503).end('ready'), 20 + Math.random() * 40)
  })
  const secure = await startTls(selfSigned('localhost', Date.now() - dayMs, Date.now() + 6.5 * dayMs))
  const hook = await startHttp((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString()))
    request.on('end', () => {
      const failing = state.hookFailures > 0
      state.hookFailures -= 1
      if (!failing) received.push({ signature: String(request.headers['lumenboard-signature']), body })
      response.writeHead(failing ? 500 : 204).end()
    })
  })
  let server = startServer()
  try {
    await waitFor(isAnswering)
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'light' })
    const page = await context.newPage()
    const visitor = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'light' })).newPage()
    watch(page)
    watch(visitor)
    await setUp(page)
    await signOutAndIn(page)
    const secret = await addWebhook(page, hook.port)
    await addMonitors(page, site.port, secure.port)
    await breakAndRecover(page, visitor)

    await waitFor(() => received.some((entry) => entry.body.includes('incident.resolved')))
    const now = Date.now() / 1000
    assert.ok(received.every((entry) => verifySignature(secret, entry.signature, entry.body, now)))
    const events = received.map((entry) => (JSON.parse(entry.body) as { event: string }).event)
    assert.deepEqual(events.sort(), ['incident.opened', 'incident.opened', 'incident.resolved', 'ping'])
    say(`${received.length} signed webhook messages verified`)

    await tourVariants(browser, context)
    await visitor.close()
    server = await surviveRestart(page, server)
    await pauseAndDelete(page)
    assert.deepEqual(problems, [])
    say('no console errors or warnings')
  } finally {
    await stopServer(server)
    await Promise.all([site.close(), secure.close(), hook.close()])
  }
}

async function tourVariants(browser: Browser, signedIn: BrowserContext): Promise<void> {
  const storageState = await signedIn.storageState()
  const variants = [
    { name: 'light', width: 1280, colorScheme: 'light' },
    { name: 'dark', width: 1280, colorScheme: 'dark' },
    { name: 'mobile-light', width: 390, colorScheme: 'light' },
    { name: 'mobile-dark', width: 390, colorScheme: 'dark' },
  ] as const
  for (const { name, width, colorScheme } of variants) {
    const context = await browser.newContext({ storageState, colorScheme, viewport: { width, height: 844 }, reducedMotion: 'reduce', isMobile: width < 640 })
    const page = await context.newPage()
    watch(page)
    await tour(page, name)
    await context.close()
    say(`every page at ${width}px in ${colorScheme}`)
  }
}

mkdirSync(output, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  await run(browser)
} finally {
  await browser.close()
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
