import type { ReactNode } from 'react'
import {
  ArrowSquareOutIcon,
  GearSixIcon,
  LightbulbFilamentIcon,
  PlugsConnectedIcon,
  PlugsIcon,
  SignOutIcon,
  SirenIcon,
  WebhooksLogoIcon,
  type Icon,
} from '@phosphor-icons/react'
import type { Incident, SessionView } from '../../../shared/types.ts'
import { request } from '../lib/api.ts'
import { useLiveBoard, type LiveState } from '../lib/live.ts'
import { useQuery } from '../lib/query.ts'
import { Link } from '../lib/router.tsx'
import { useSession } from '../lib/session.tsx'
import { WindowMark } from '../ui/brand.tsx'
import { Button, buttonClass } from '../ui/button.tsx'
import { cx } from '../ui/cx.ts'
import { showFailure } from '../ui/toast.tsx'

const sections: { href: string; label: string; icon: Icon; owns: string }[] = [
  { href: '/', label: 'Board', icon: LightbulbFilamentIcon, owns: '/monitors' },
  { href: '/incidents', label: 'Incidents', icon: SirenIcon, owns: '/incidents' },
  { href: '/webhooks', label: 'Webhooks', icon: WebhooksLogoIcon, owns: '/webhooks' },
  { href: '/settings', label: 'Settings', icon: GearSixIcon, owns: '/settings' },
]

function LiveMark({ state }: { state: LiveState }) {
  const lost = state === 'lost'
  const label = { live: 'Live', connecting: 'Connecting', lost: 'Reconnecting' }[state]
  const IconGlyph = lost ? PlugsIcon : PlugsConnectedIcon
  return (
    <span className={cx('flex items-center gap-1.5 text-sm', lost ? 'text-warn-ink' : 'text-faint')}>
      <IconGlyph weight="duotone" className={cx('size-4.5', state === 'live' && 'text-ok')} />
      <span className={lost ? '' : 'max-sm:sr-only'}>{label}</span>
    </span>
  )
}

function Navigation({ path, open }: { path: string; open: number }) {
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 flex justify-around border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] sm:static sm:justify-start sm:gap-1 sm:border-0 sm:bg-transparent sm:pb-0"
    >
      {sections.map(({ href, label, icon: IconGlyph, owns }) => {
        const active = path === href || path.startsWith(owns)
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cx(
              'relative flex flex-1 flex-col items-center gap-0.5 rounded-full px-3 py-2 text-xs font-medium transition-colors sm:flex-none sm:flex-row sm:gap-2 sm:text-[15px]',
              active ? 'text-ink sm:bg-ink/12' : 'text-soft hover:text-ink',
            )}
          >
            <IconGlyph weight="duotone" className={cx('size-5.5 sm:size-5', active && 'text-brand')} />
            {label}
            {href === '/incidents' && open > 0 && (
              <span className="absolute top-1 left-1/2 ml-2 grid h-5 min-w-5 place-items-center rounded-full bg-bad-wash px-1 text-xs font-semibold text-bad-ink sm:static sm:ml-0">
                {open}
                <span className="sr-only"> open</span>
              </span>
            )}
          </Link>
        )
      })}
    </nav>
  )
}

export function Shell({ path, children }: { path: string; children: ReactNode }) {
  const { adopt } = useSession()
  const live = useLiveBoard()
  const incidents = useQuery<Incident[]>('/api/incidents')
  const open = incidents.data?.filter((incident) => incident.resolvedAt === null).length ?? 0

  const signOut = async () => {
    try {
      adopt(await request<SessionView>('POST', '/api/logout'))
    } catch (error) {
      showFailure(error)
    }
  }

  return (
    <div className="pb-28 sm:pb-16">
      <div data-theme="dark" className="bg-[#171130] text-ink">
        <header className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-4 sm:gap-6 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5 rounded-control font-display text-xl">
            <WindowMark className="size-9" />
            <span className="sm:max-lg:sr-only">Lumenboard</span>
          </Link>
          <Navigation path={path} open={open} />
          <div className="ml-auto flex items-center gap-1">
            <LiveMark state={live} />
            <a href="/status" className={buttonClass('ghost', 'small')} title="Open the status page">
              <ArrowSquareOutIcon weight="duotone" className="size-5" />
              <span className="max-lg:sr-only">Status page</span>
            </a>
            <Button look="ghost" size="icon" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}>
              <SignOutIcon weight="duotone" className="size-5" />
            </Button>
          </div>
        </header>
      </div>
      <main>{children}</main>
    </div>
  )
}
