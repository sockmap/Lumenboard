import { ArrowLeftIcon } from '@phosphor-icons/react'
import { Link } from '../lib/router.tsx'

export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="flex w-fit items-center gap-1.5 rounded-sm text-sm text-soft hover:text-ink">
      <ArrowLeftIcon weight="duotone" className="size-4" />
      {label}
    </Link>
  )
}
