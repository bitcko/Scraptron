import { ArrowLeft, Bell, Bot, ChartColumn, Contact, Inbox, KeyRound, LayoutDashboard, Palette, Plug, Server, ShieldCheck, UserRound, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { useAuthStatus, useMe } from '@/features/auth/use-auth'
import { useUsageAvailable } from '@/features/usage/use-usage-view-model'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { NavRow, type NavItem } from './nav-row'

/** `demo`: only with the demo data. `demoServer`: only on a demo server (`SCRAPTRON_DEMO_DAYS`). */
type Page = NavItem & { admin?: boolean; demo?: boolean; demoServer?: boolean }

const GROUPS: { key: string; pages: Page[] }[] = [
  { key: 'you', pages: [
    { to: routes.account, key: 'account', icon: <UserRound size={16} /> },
    { to: routes.security, key: 'security', icon: <ShieldCheck size={16} /> },
    { to: routes.notifications, key: 'notifications', icon: <Bell size={16} /> },
    { to: routes.appearance, key: 'appearance', icon: <Palette size={16} /> },
  ] },
  { key: 'company', pages: [
    { to: routes.overview, key: 'overview', icon: <LayoutDashboard size={16} /> },
    { to: routes.agents, key: 'agents', icon: <Bot size={16} /> },
    { to: routes.permissions, key: 'permissions', icon: <KeyRound size={16} /> },
    { to: routes.teams, key: 'teams', icon: <Users size={16} /> },
    { to: routes.tools, key: 'tools', icon: <Plug size={16} /> },
    { to: routes.usage, key: 'usage', icon: <ChartColumn size={16} />, demo: true },
    { to: routes.people, key: 'people', icon: <Contact size={16} />, admin: true },
    { to: routes.demoRequests, key: 'demoRequests', icon: <Inbox size={16} />, admin: true, demoServer: true },
  ] },
  { key: 'machines', pages: [{ to: routes.workers, key: 'workers', icon: <Server size={16} /> }] },
]

/** The sidebar while you are in Settings: its pages, and the way back to where you were. */
export function SettingsNav({ mini, back }: { mini: boolean; back: string }) {
  const t = useTranslations('Settings')
  const account = useTranslations('Account')
  const me = useMe()
  const usage = useUsageAvailable()
  const demoServer = !!useAuthStatus().data?.demo_days
  const shown = (p: Page) => (!p.admin || me?.role === 'admin') && (!p.demo || usage) && (!p.demoServer || demoServer)
  return (
    <nav aria-label={t('title')} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 py-3">
      <Link to={back} title={mini ? t('back') : undefined} aria-label={mini ? t('back') : undefined}
        className={cn('flex h-8 shrink-0 max-lg:h-11 items-center gap-2.5 rounded-lg border border-line bg-surface text-[13px] font-medium shadow-sm hover:border-accent/50', mini ? 'justify-center' : 'px-2.5')}>
        <ArrowLeft size={16} aria-hidden className="text-accent" /> {!mini && t('back')}
      </Link>
      {GROUPS.map((g) => (
        <div key={g.key} className="flex flex-col gap-0.5">
          {!mini && <h2 className="px-2.5 pb-1 text-[12px] font-semibold text-muted">{t(g.key)}</h2>}
          {g.pages.filter(shown).map((p) => <NavRow key={p.to} item={p} mini={mini} note={p.key === 'security' && me && !me.two_factor ? account('twoFactorOff') : undefined} />)}
        </div>
      ))}
    </nav>
  )
}
