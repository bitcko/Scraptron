import type { ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'

export interface NavItem {
  to: string
  /** Its name in `Nav`. */
  key: string
  icon: ReactNode
  count?: 'running' | 'plans'
}

/** One page in the sidebar: its icon (alone when the sidebar is folded), name and live count. */
export function NavRow({ item: n, mini, count = 0, note }: { item: NavItem; mini: boolean; count?: number; note?: string }) {
  const t = useTranslations()
  const label = t(`Nav.${n.key}`)
  return (
    <NavLink
      to={n.to}
      title={mini ? label : undefined}
      aria-label={mini ? label : undefined}
      className={({ isActive }) =>
        cn(
          'group relative flex h-8 shrink-0 items-center gap-2.5 max-lg:h-11 rounded-lg text-[13px] font-medium tracking-[-0.005em] transition-colors duration-150',
          mini ? 'justify-center px-0' : 'px-2.5',
          isActive ? 'bg-fg/[0.07] text-fg' : 'text-muted hover:bg-fg/[0.04] hover:text-fg',
        )
      }
    >
      {({ isActive }) => (
        <>
          <span className={cn('relative', isActive && 'text-accent')}>
            {n.icon}
            {mini && count > 0 && <span aria-hidden className={cn('absolute -top-1 -right-1.5 h-2 w-2 rounded-full', n.count === 'running' ? 'scraptron-live bg-ok' : 'bg-warn')} />}
          </span>
          {!mini && <span className="flex-1">{label}</span>}
          {!mini && note && <span className="rounded-full bg-warn/15 px-1.5 text-[11px] font-medium text-warn">{note}</span>}
          {!mini && count > 0 && (
            <span
              className={cn(
                'inline-flex h-[18px] min-w-5 items-center justify-center gap-1 rounded-md px-1.5 font-mono text-[10.5px] font-medium tabular-nums',
                n.count === 'running' ? 'bg-ok/15 text-ok' : 'bg-warn/15 text-warn',
              )}
              aria-label={n.count === 'running' ? t('Nav.running', { n: count }) : t('Nav.waiting', { n: count })}
            >
              {n.count === 'running' && <span aria-hidden className="scraptron-live h-1.5 w-1.5 rounded-full bg-ok" />}
              {count}
            </span>
          )}
        </>
      )}
    </NavLink>
  )
}
