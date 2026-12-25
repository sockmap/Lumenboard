import type { ReactNode } from 'react'
import { CloudWarningIcon, type Icon } from '@phosphor-icons/react'
import type { RequestError } from '../lib/api.ts'
import { Button } from './button.tsx'
import { cx } from './cx.ts'

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx('rounded-panel border border-line bg-panel', className)}>{children}</section>
}

export function PanelHead({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-5 pb-3">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {note && <p className="text-sm text-faint">{note}</p>}
      </div>
      {children}
    </div>
  )
}

interface NoticeProps {
  icon: Icon
  title: string
  children: ReactNode
  action?: ReactNode
}

export function Notice({ icon: IconGlyph, title, children, action }: NoticeProps) {
  return (
    <div className="grid animate-rise justify-items-center gap-3 px-6 py-14 text-center">
      <IconGlyph weight="duotone" className="size-11 text-brand" />
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="max-w-md text-soft">{children}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function LoadFailure({ error, retry }: { error: RequestError; retry: () => void }) {
  return (
    <Notice
      icon={CloudWarningIcon}
      title={error.status === 404 ? 'This is not here' : 'This did not load'}
      action={<Button onClick={retry}>Try again</Button>}
    >
      {error.status === 404 ? 'It may have been deleted, or the address is wrong.' : error.message}
    </Notice>
  )
}

export function Bone({ className }: { className: string }) {
  return <div aria-hidden="true" className={cx('animate-shimmer rounded-control bg-ink/8', className)} />
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="grid gap-4 p-5">
      {Array.from({ length: rows }, (_, index) => (
        <Bone key={index} className="h-11" />
      ))}
    </div>
  )
}
