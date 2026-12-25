import type { ReactNode } from 'react'
import { CompassIcon } from '@phosphor-icons/react'
import { Link, usePath } from './lib/router.tsx'
import { useSession } from './lib/session.tsx'
import { BoardPage } from './pages/board.tsx'
import { EntryPage } from './pages/entry.tsx'
import { IncidentPage, IncidentsPage } from './pages/incidents.tsx'
import { MonitorPage } from './pages/monitor.tsx'
import { SettingsPage } from './pages/settings.tsx'
import { Shell } from './pages/shell.tsx'
import { StatusPage } from './pages/status.tsx'
import { WebhooksPage } from './pages/webhooks.tsx'
import { buttonClass } from './ui/button.tsx'
import { LoadFailure, LoadingRows, Notice, Panel } from './ui/surface.tsx'

function MissingPage() {
  return (
    <Panel>
      <Notice
        icon={CompassIcon}
        title="There is no page here"
        action={
          <Link href="/" className={buttonClass('primary')}>
            Go to the board
          </Link>
        }
      >
        The address may be mistyped.
      </Notice>
    </Panel>
  )
}

function pageFor(path: string): ReactNode {
  const [, section, id] = /^\/(monitors|incidents)\/(\d+)$/.exec(path) ?? []
  if (section === 'monitors') return <MonitorPage key={id} id={Number(id)} />
  if (section === 'incidents') return <IncidentPage key={id} id={Number(id)} />
  if (path === '/') return <BoardPage />
  if (path === '/incidents') return <IncidentsPage />
  if (path === '/webhooks') return <WebhooksPage />
  if (path === '/settings') return <SettingsPage />
  return <MissingPage />
}

function PrivateApp({ path }: { path: string }) {
  const { session, error, refresh } = useSession()
  if (!session) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-16">
        <Panel>{error ? <LoadFailure error={error} retry={() => void refresh()} /> : <LoadingRows />}</Panel>
      </main>
    )
  }
  if (session.username === null) return <EntryPage key={String(session.setupRequired)} session={session} />
  return <Shell path={path}>{pageFor(path)}</Shell>
}

export function App() {
  const path = usePath()
  return path === '/status' ? <StatusPage /> : <PrivateApp path={path} />
}
