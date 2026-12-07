import { Clock } from 'lucide-react'
import { useFormatter, useTranslations } from 'use-intl'
import { useMe } from './use-auth'

/** Where people install Scraptron for themselves. */
const INSTALL_URL = 'https://scraptron.com/install'

/** A strip across the top for a demo account: when it closes, and how to keep working. */
export function DemoBanner() {
  const t = useTranslations('Auth')
  const format = useFormatter()
  const me = useMe()
  if (!me?.expires_at) return null
  const date = format.dateTime(new Date(me.expires_at), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-accent/25 bg-accent/10 px-4 py-2 text-[13px]">
      <Clock size={14} className="shrink-0 text-accent" />
      <span>{t('demoBanner', { date })}</span>
      <a href={INSTALL_URL} target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">{t('demoInstall')}</a>
    </div>
  )
}
