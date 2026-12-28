import { useQuery } from '@tanstack/react-query'
import { DemoBanner } from '@/features/auth/demo-banner'
import { CheckSquare, ChevronsLeft, ChevronsRight, Crown, FolderKanban, LogOut, Menu, Orbit, Plus, Settings, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { useAuthActions, useMe } from '@/features/auth/use-auth'
import { useLiveConnected } from '@/features/shared/live-context'
import { NotificationAlerts } from '@/features/notifications/components/notification-alerts'
import { NotificationBell } from '@/features/notifications/components/notification-bell'
import { routes } from '@/lib/routes'
import { useMedia } from '@/lib/use-media'
import { cn } from '@/lib/utils'
import { Mark, Wordmark } from '@/ui/logo'
import { personInitials } from '@/domain/services'
import { buttonLook } from '@/ui/atoms/button-look'
import { SidebarHistory } from '@/features/history/components/sidebar-history'
import { NavRow, type NavItem } from './nav-row'
import { SettingsNav } from './settings-nav'
import { NARROW, TopBar } from './top-bar'

/** The floating agent: its own chunk, so the first page doesn't wait for it (it loads three.js later still). */
const AgentCompanion = lazy(() => import('@/features/office/components/agent-companion').then((m) => ({ default: m.AgentCompanion })))

/** The daily work, always there. */
const MAIN: NavItem[] = [
  { to: routes.ceo, key: 'ceo', icon: <Crown size={16} />, count: 'plans' },
  { to: routes.projects, key: 'projects', icon: <FolderKanban size={16} /> },
  { to: routes.tasks, key: 'tasks', icon: <CheckSquare size={16} /> },
  { to: routes.office, key: 'office', icon: <Orbit size={16} />, count: 'running' },
]
const COLLAPSE_KEY = 'scraptron.sidebar.collapsed'

/** Agents working now and plans waiting for your approval: shown next to Office and CEO Manager. */
function useCounts() {
  const { sessions, manager } = useRepositories()
  const running = useQuery({ queryKey: ['sessions', { active: true }], queryFn: async () => unwrap(await sessions.list({ active: true })) })
  const plans = useQuery({ queryKey: ['plans', 'pending'], queryFn: async () => unwrap(await manager.plans({ status: 'pending' })) })
  return { running: running.data?.length ?? 0, plans: plans.data?.filter((p) => p.can_decide !== false).length ?? 0 }
}

/** What the phone's top bar calls the page. */
function barTitle(path: string) {
  if (path === routes.home) return 'Chat.newChat'
  if (path.startsWith(routes.settings)) return 'Settings.title'
  const page = MAIN.find((n) => path.startsWith(n.to))
  return page ? `Nav.${page.key}` : 'Common.appName'
}

export function AppShell({ children }: { children: ReactNode }) {
  const t = useTranslations()
  const [open, setOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(() => typeof localStorage !== 'undefined' && localStorage.getItem(COLLAPSE_KEY) === '1')
  const location = useLocation()
  const chatting = location.pathname === routes.home || location.pathname === routes.ceo || location.pathname.startsWith('/chat/')
  const fullBleed = chatting || location.pathname.startsWith(routes.office)
  // Pages with a Kanban board use the whole width, so its columns fit side by side.
  const wide = location.pathname === routes.tasks || /^\/projects\/[^/]+$/.test(location.pathname)
  const inChat = location.pathname.startsWith('/chat/')
  // The phone's top bar: a chat fills it with its own name and menu.
  const narrow = useMedia(NARROW)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const counts = useCounts()
  const connected = useLiveConnected()
  // Going to another page closes the menu.
  const [menuPath, setMenuPath] = useState(location.pathname)
  if (menuPath !== location.pathname) {
    setMenuPath(location.pathname)
    setOpen(false)
  }
  // Settings has a menu of its own; leaving it goes back to where you were.
  const inSettings = location.pathname.startsWith(routes.settings)
  const here = `${location.pathname}${location.search}`
  const [back, setBack] = useState<string>(inSettings ? routes.home : here)
  if (!inSettings && back !== here) setBack(here)
  const toggle = () => {
    setCollapsed(!collapsed)
    localStorage.setItem(COLLAPSE_KEY, collapsed ? '0' : '1')
  }

  const nav = (mini: boolean) => (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 py-3">
      <nav className="flex flex-col gap-0.5" aria-label={t('Nav.main')}>
        <Link to={routes.home} title={mini ? t('Chat.newChat') : undefined} aria-label={mini ? t('Chat.newChat') : undefined}
          className={cn('mb-1.5 flex h-8 shrink-0 max-lg:h-11 items-center gap-2.5 rounded-lg border border-line bg-surface text-[13px] font-medium shadow-sm hover:border-accent/50', mini ? 'justify-center' : 'px-2.5')}>
          <Plus size={16} aria-hidden className="text-accent" /> {!mini && t('Chat.newChat')}
        </Link>
        {MAIN.map((n) => <NavRow key={n.to} item={n} mini={mini} count={n.count ? counts[n.count] : 0} />)}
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
      {inSettings ? <SettingsNav mini={mini} back={back} /> : nav(mini)}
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
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-surface shadow-xl">{sidebar(false)}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner />
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line bg-surface px-0.5 lg:hidden">
          <button type="button" className="grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-surface-2" aria-label={open ? t('Common.closeMenu') : t('Common.openMenu')} onClick={() => setOpen(!open)}>
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
          {inChat ? <div ref={setSlot} className="flex min-w-0 flex-1 items-center" /> : (
            <>
              <span className="min-w-0 flex-1 truncate font-semibold">{t(barTitle(location.pathname))}</span>
              <NotificationBell className="h-11 w-11" />
              {location.pathname !== routes.home && <Link to={routes.home} aria-label={t('Chat.newChat')} title={t('Chat.newChat')} className={buttonLook({ variant: 'ghost', size: 'icon', className: 'h-11 w-11' })}><Plus size={18} aria-hidden /></Link>}
            </>
          )}
        </header>
        <main className={cn('min-h-0 flex-1', fullBleed ? 'overflow-hidden' : 'overflow-y-auto')}>
          {fullBleed ? <div className="h-full"><TopBar value={narrow ? slot : null}>{children}</TopBar></div> : <div className={cn('mx-auto px-4 py-6 pb-28 sm:px-6 sm:pb-32 lg:px-8', wide ? 'max-w-[120rem]' : 'max-w-7xl')}>{children}</div>}
        </main>
        {/* Everywhere but the office, which shows every robot already, the chats, where it would cover Send, and Settings. The page ends with room for it (pb-28). */}
        {!fullBleed && !inSettings && (
          <Suspense fallback={null}>
            <AgentCompanion />
          </Suspense>
        )}
      </div>
    </div>
  )
}

/** You at the bottom of the sidebar: Settings and sign out, and a gear that goes straight to Settings. */
function UserMenu({ mini }: { mini: boolean }) {
  const t = useTranslations()
  const me = useMe()
  const { logout } = useAuthActions()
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
    <div ref={ref} className={cn('relative flex items-center gap-1', mini && 'flex-col')}>
      {open && (
        <div role="menu" aria-label={t('Account.menu')} className={cn('absolute bottom-full z-30 mb-2 rounded-xl border border-line bg-surface-3 p-1 shadow-lg', mini ? 'left-0 w-60' : 'inset-x-0')}>
          {me && (
            <div className="px-2.5 pt-1.5 pb-2">
              <p className="truncate text-[13px] font-medium">{me.name}</p>
              <p className="truncate text-[12px] text-muted">{me.email}</p>
            </div>
          )}
          <Link role="menuitem" to={routes.settings} onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] hover:bg-fg/[0.06] max-lg:min-h-11">
            <Settings size={15} className="text-muted" /> {t('Settings.title')}
          </Link>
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
        className={cn('flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-fg/[0.05]', mini && 'justify-center')}
      >
        <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">{personInitials(name)}</span>
        {!mini && (
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{name}</span>
            <span className="block truncate text-[11px] text-muted">{me?.role === 'admin' ? t('People.role.admin') : t('People.role.member')}</span>
          </span>
        )}
      </button>
      <Link to={routes.settings} aria-label={t('Settings.title')} title={t('Settings.title')} className={buttonLook({ variant: 'ghost', size: 'icon', className: mini ? 'order-first' : 'max-lg:h-11 max-lg:w-11' })}><Settings size={16} aria-hidden /></Link>
    </div>
  )
}
