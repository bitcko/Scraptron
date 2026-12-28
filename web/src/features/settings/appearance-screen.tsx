import { Monitor, Moon, Sun } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/ui/molecules'
import { useTheme, type ThemeChoice } from '@/ui/theme'

const THEMES: { id: ThemeChoice; key: string; icon: ReactNode }[] = [
  { id: 'system', key: 'themeSystem', icon: <Monitor size={18} aria-hidden /> },
  { id: 'light', key: 'themeLight', icon: <Sun size={18} aria-hidden /> },
  { id: 'dark', key: 'themeDark', icon: <Moon size={18} aria-hidden /> },
]

/** How Scraptron looks in this browser. */
export function AppearanceScreen() {
  const t = useTranslations()
  const [theme, setTheme] = useTheme()
  return (
    <>
      <PageHeader title={t('Settings.appearance')} sub={t('Settings.appearanceSub')} />
      <h2 id="theme" className="mb-2 text-[15px] font-semibold">{t('Common.theme')}</h2>
      <div role="radiogroup" aria-labelledby="theme" className="grid max-w-xl gap-3 sm:grid-cols-3">
        {THEMES.map((x) => (
          <button key={x.id} type="button" role="radio" aria-checked={theme === x.id} onClick={() => setTheme(x.id)}
            className={cn('flex cursor-pointer items-center gap-3 rounded-xl border bg-surface p-4 text-left text-[13.5px] font-medium', theme === x.id ? 'border-accent text-accent' : 'border-line hover:border-accent/50')}>
            {x.icon} {t(`Common.${x.key}`)}
          </button>
        ))}
      </div>
    </>
  )
}
