import { Orbit, Crown, Server } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { Card, Empty, PageHeader } from '@/ui/molecules'

const ICONS = { ceo: <Crown size={30} />, office: <Orbit size={30} />, workers: <Server size={30} /> }

/** Screens planned for later build steps. */
export function ComingSoon({ feature }: { feature: 'ceo' | 'office' | 'workers' }) {
  const t = useTranslations('Soon')
  return (
    <>
      <PageHeader title={t(`${feature}Title`)} />
      <Card>
        <Empty icon={ICONS[feature]} title={t(`${feature}Title`)}>
          {t(`${feature}Body`)}
        </Empty>
      </Card>
    </>
  )
}
