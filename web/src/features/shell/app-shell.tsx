import { useQuery } from '@tanstack/react-query'
import { DemoBanner } from '@/features/auth/demo-banner'
import { Bot, ChartColumn, CheckSquare, ChevronRight, ChevronsLeft, ChevronsRight, Contact, Crown, Ellipsis, FolderKanban, Inbox, LayoutDashboard, LogOut, Menu, Monitor, Moon, Orbit, Plug, Plus, Server, ShieldCheck, Sun, UserRound, Users, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { useAuthActions, useAuthStatus, useMe } from '@/features/auth/use-auth'
import { useLiveConnected } from '@/features/shared/live-context'
import { NotificationAlerts } from '@/features/notifications/components/notification-alerts'
import { NotificationBell } from '@/features/notifications/components/notification-bell'
import { routes } from '@/lib/routes'
import { useUsageAvailable } from '@/features/usage/use-usage-view-model'
import { cn } from '@/lib/utils'
import { Mark, Wordmark } from '@/ui/logo'
import { personInitials } from '@/domain/services'
import { useTheme, type ThemeChoice } from '@/ui/theme'
import { SidebarHistory } from '@/features/history/components/sidebar-history'

/** The floating agent: its own chunk, so the first page doesn't wait for it (it loads three.js later still). */
const AgentCompanion = lazy(() => import('@/features/office/components/agent-companion').then((m) => ({ default: m.AgentCompanion })))

/** `demoServer`: only on a demo server (`SCRAPTRON_DEMO_DAYS`). */
type Item = { to: string; key: string; icon: ReactNode; admin?: boolean; demo?: boolean; demoServer?: boolean; count?: 'running' | 'plans' }
/** The daily work, always there. */
const MAIN: Item[] = [
  { to: routes.ceo, key: 'ceo', icon: <Crown size={16} />, count: 'plans' },
  { to: routes.projects, key: 'projects', icon: <FolderKanban size={16} /> },
  { to: routes.tasks, key: 'tasks', icon: <CheckSquare size={16} /> },
  { to: routes.office, key: 'office', icon: <Orbit size={16} />, count: 'running' },
]
/** The company and its machines, folded away until you need them. */
const MORE: Item[] = [
  { to: routes.overview, key: 'overview', icon: <LayoutDashboard size={16} /> },
  { to: routes.agents, key: 'agents', icon: <Bot size={16} /> },
  { to: routes.teams, key: 'teams', icon: <Users size={16} /> },
  { to: routes.tools, key: 'tools', icon: <Plug size={16} /> },
  { to: routes.workers, key: 'workers', icon: <Server size={16} /> },
  { to: routes.usage, key: 'usage', icon: <ChartColumn size={16} />, demo: true },
  { to: routes.people, key: 'people', icon: <Contact size={16} />, admin: true },
  { to: routes.demoRequests, key: 'demoRequests', icon: <Inbox size={16} />, admin: true, demoServer: true },
]

const THEMES: { id: ThemeChoice; icon: ReactNode; key: string }[] = [
  { id: 'light', icon: <Sun size={15} />, key: 'themeLight' },
  { id: 'system', icon: <Monitor size={15} />, key: 'themeSystem' },
  { id: 'dark', icon: <Moon size={15} />, key: 'themeDark' },
]

const COLLAPSE_KEY = 'scraptron.sidebar.collapsed'

/** Agents working now and plans waiting for your approval: shown next to Office and CEO Manager. */
function useCounts() {
  const { sessions, manager } = useRepositories()
  const running = useQuery({ queryKey: ['sessions', { active: true }], queryFn: async () => unwrap(await sessions.list({ active: true })) })
  const plans = useQuery({ queryKey: ['plans', 'pending'], queryFn: async () => unwrap(await manager.plans({ status: 'pending' })) })
  return { running: running.data?.length ?? 0, plans: plans.data?.filter((p) => p.can_decide !== false).length ?? 0 }
}

export function AppShell({ children }: { children: ReactNode }) {
  const t = useTranslations()
  const [open, setOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(() => typeof localStorage !== 'undefined' && localStorage.getItem(COLLAPSE_KEY) === '1')
  const location = useLocation()
  const chatting = location.pathname === routes.home || location.pathname === routes.ceo || location.pathname.startsWith('/chat/')
  const fullBleed = chatting || location.pathname.startsWith(routes.office)
  // Pages with a Kanban board use the whole width, so its columns fit side by side.
  const wide = location.pathname === routes.tasks || /^\/projects\/[^/]+$/.test(location.pathname)
  const me = useMe()
  const usage = useUsageAvailable()
  const demoServer = !!useAuthStatus().data?.demo_days
  const counts = useCounts()
  const connected = useLiveConnected()
  // Going to another page closes the menu.
  const [menuPath, setMenuPath] = useState(location.pathname)
  if (menuPath !== location.pathname) {
    setMenuPath(location.pathname)
    setOpen(false)
  }
  const toggle = () => {
    setCollapsed(!collapsed)
    localStorage.setItem(COLLAPSE_KEY, collapsed ? '0' : '1')
  }

  const link = (n: Item, mini: boolean) => {
    const count = n.count ? counts[n.count] : 0
    const label = t(`Nav.${n.key}`)
    return (
      <NavLink
        key={n.to}
        to={n.to}
        title={mini ? label : undefined}
        aria-label={mini ? label : undefined}
        className={({ isActive }) =>
          cn(
            'group relative flex h-8 shrink-0 items-center gap-2.5 rounded-lg text-[13px] font-medium tracking-[-0.005em] transition-colors duration-150',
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
  const more = MORE.filter((n) => (!n.admin || me?.role === 'admin') && (!n.demo || usage) && (!n.demoServer || demoServer))
  const inMore = more.some((n) => location.pathname.startsWith(n.to))

  const nav = (mini: boolean) => (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 py-3">
      <nav className="flex flex-col gap-0.5" aria-label={t('Nav.main')}>
        <Link to={routes.home} title={mini ? t('Chat.newChat') : undefined} aria-label={mini ? t('Chat.newChat') : undefined}
          className={cn('mb-1.5 flex h-8 shrink-0 items-center gap-2.5 rounded-lg border border-line bg-surface text-[13px] font-medium shadow-sm hover:border-accent/50', mini ? 'justify-center' : 'px-2.5')}>
          <Plus size={16} aria-hidden className="text-accent" /> {!mini && t('Chat.newChat')}
        </Link>
        {MAIN.map((n) => link(n, mini))}
        {mini ? more.map((n) => link(n, mini)) : (
          <>
            <button type="button" aria-expanded={moreOpen || inMore} onClick={() => setMoreOpen(!moreOpen)} className="flex h-8 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-muted hover:bg-fg/[0.04] hover:text-fg">
              <Ellipsis size={16} aria-hidden /> <span className="flex-1 text-left">{t('Nav.more')}</span>
              <ChevronRight size={13} aria-hidden className={cn('transition-transform duration-150 motion-reduce:transition-none', (moreOpen || inMore) && 'rotate-90')} />
            </button>
            {(moreOpen || inMore) && <div className="flex flex-col gap-0.5 pl-3">{more.map((n) => link(n, mini))}</div>}
          </>
        )}
      </nav>
      {!mini && <SidebarHistory />}
    </div>
  )

  const sidebar = (mini: boolean) => (
    <div className="flex h-full flex-col">
      <div className={cn('flex h-12 items-center gap-2.5 border-b border-line', mini ? 'justify-center px-2' : 'px-4')}>
        <span title={connected ? t('Nav.live') : t('Nav.offline')} className="shrink-0">
          <Mark size={26} dim={!connected} label={connected ? t('Nav.live') : t('Nav.offline')} />
        </span>
        {!mini && <span role="img" aria-label={t('Common.appName')} className="flex flex-1"><Wordmark height={12} /></span>}
        {!mini && <NotificationBell />}
      </div>
      {mini && (
        <div className="flex justify-center border-b border-line py-2">
          <NotificationBell />
        </div>
      )}
      {nav(mini)}
      <div className="border-t border-line p-2">
        <UserMenu mini={mini} />
      </div>
    </div>
  )

  return (
    <div className="flex h-full">
      <NotificationAlerts />
      <aside className={cn('relative hidden shrink-0 border-r border-line bg-surface transition-[width] duration-200 lg:block', collapsed ? 'w-14' : 'w-64')}>
        {sidebar(collapsed)}
        <button
          type="button"
          onClick={toggle}
          aria-label={collapsed ? t('Nav.expand') : t('Nav.collapse')}
          title={collapsed ? t('Nav.expand') : t('Nav.collapse')}
          className="absolute top-3 -right-3 z-10 grid h-6 w-6 cursor-pointer place-items-center rounded-full border border-line bg-surface-3 text-muted shadow-sm hover:text-fg"
        >
          {collapsed ? <ChevronsRight size={13} /> : <ChevronsLeft size={13} />}
        </button>
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 bg-surface shadow-xl">{sidebar(false)}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner />
        <header className="flex h-12 items-center gap-3 border-b border-line bg-surface px-4 lg:hidden">
          <button type="button" className="rounded-md p-1.5 hover:bg-surface-2" aria-label={open ? t('Common.closeMenu') : t('Common.openMenu')} onClick={() => setOpen(!open)}>
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
          <span className="flex-1 font-semibold">{t('Common.appName')}</span>
          <NotificationBell />
        </header>
        <main className={cn('min-h-0 flex-1', fullBleed ? 'overflow-hidden' : 'overflow-y-auto')}>
          {fullBleed ? <div className="h-full">{children}</div> : <div className={cn('mx-auto px-4 py-6 pb-28 sm:px-6 sm:pb-32 lg:px-8', wide ? 'max-w-[120rem]' : 'max-w-7xl')}>{children}</div>}
        </main>
        {/* Everywhere but the office, which shows every robot already, and the chats, where it would cover Send. The page ends with room for it (pb-28). */}
        {!fullBleed && (
          <Suspense fallback={null}>
            <AgentCompanion />
          </Suspense>
        )}
      </div>
    </div>
  )
}

/** You: account, security, theme and sign out, in one menu at the bottom of the sidebar. */
function UserMenu({ mini }: { mini: boolean }) {
  const t = useTranslations()
  const me = useMe()
  const { logout } = useAuthActions()
  const [theme, setTheme] = useTheme()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])
  const name = me?.name ?? t('Common.appName')
  return (
    <div ref={ref} className="relative">
      {open && (
        <div role="menu" aria-label={t('Account.menu')} className={cn('absolute bottom-full z-30 mb-2 rounded-xl border border-line bg-surface-3 p-1 shadow-lg', mini ? 'left-0 w-60' : 'inset-x-0')}>
          {me && (
            <div className="px-2.5 pt-1.5 pb-2">
              <p className="truncate text-[13px] font-medium">{me.name}</p>
              <p className="truncate text-[12px] text-muted">{me.email}</p>
            </div>
          )}
          <Link role="menuitem" to={routes.account} onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] hover:bg-fg/[0.06]">
            <UserRound size={15} className="text-muted" /> {t('Account.settings')}
          </Link>
          <Link role="menuitem" to={routes.security} onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] hover:bg-fg/[0.06]">
            <ShieldCheck size={15} className="text-muted" /> {t('Account.security')}
            {me && !me.two_factor && <span className="ml-auto rounded-full bg-warn/15 px-1.5 text-[11px] font-medium text-warn">{t('Account.twoFactorOff')}</span>}
          </Link>
          <div className="my-1.5 flex rounded-lg bg-surface-2 p-1" role="radiogroup" aria-label={t('Common.theme')}>
            {THEMES.map((th) => (
              <button
                key={th.id}
                type="button"
                role="radio"
                aria-checked={theme === th.id}
                aria-label={t(`Common.${th.key}`)}
                title={t(`Common.${th.key}`)}
                onClick={() => setTheme(th.id)}
                className={cn('flex flex-1 cursor-pointer items-center justify-center rounded-md py-1.5 text-muted', theme === th.id && 'bg-surface text-fg shadow-sm')}
              >
                {th.icon}
              </button>
            ))}
          </div>
          <button role="menuitem" type="button" onClick={() => logout.execute()} className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] text-danger hover:bg-danger/10">
            <LogOut size={15} /> {t('Auth.signOut')}
          </button>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('Account.menuFor', { name })}
        className={cn('flex w-full cursor-pointer items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-fg/[0.05]', mini && 'justify-center')}
      >
        <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">{personInitials(name)}</span>
        {!mini && (
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{name}</span>
            <span className="block truncate text-[11px] text-muted">{me?.role === 'admin' ? t('People.role.admin') : t('People.role.member')}</span>
          </span>
        )}
      </button>
    </div>
  )
}
