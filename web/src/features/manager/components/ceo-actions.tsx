import { ClipboardList, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { PageGuide } from '@/features/shared/page-guide'
import { Badge, Button } from '@/ui/atoms'
import { usePlansWaiting } from '../use-plans'
import { ManagerSettingsDialog } from './manager-settings'

/** At the top of the CEO Manager's chats: its plans, from every chat, and its settings. */
export function CeoActions({ plansOpen, onPlans }: { plansOpen: boolean; onPlans: () => void }) {
  const t = useTranslations('Manager')
  const waiting = usePlansWaiting().count
  const [settings, setSettings] = useState(false)
  return (
    <>
      <PageGuide page="ceo" />
      <Button size="sm" variant={plansOpen ? 'secondary' : 'ghost'} aria-expanded={plansOpen} aria-label={waiting ? t('plansWaiting', { n: waiting }) : t('plans')} onClick={onPlans}>
        <ClipboardList size={15} aria-hidden /> <span className="max-sm:hidden">{t('plans')}</span> {waiting > 0 && <Badge tone="amber">{waiting}</Badge>}
      </Button>
      <Button size="icon" variant="ghost" aria-label={t('settings')} title={t('settings')} onClick={() => setSettings(true)}><Settings2 size={15} aria-hidden /></Button>
      <ManagerSettingsDialog open={settings} onOpenChange={setSettings} />
    </>
  )
}
