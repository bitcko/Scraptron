import { MonitorSmartphone } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { DEVICE_KINDS, type DeviceKind } from '@/domain/models'
import { Card, CardHeader } from '@/ui/molecules'
import { useDevices } from './use-devices'

/** Which notifications your own machines show as the system's own (each machine can be turned off on Workers). */
export function DevicesCard() {
  const t = useTranslations('Notifications.devices')
  const { kinds: saved, save } = useDevices()
  const kinds = saved ?? []
  const toggle = (k: DeviceKind, on: boolean) => void save.execute(on ? [...kinds, k] : kinds.filter((x) => x !== k))
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><MonitorSmartphone size={16} aria-hidden /> {t('title')}</span>} sub={t('sub')} />
      {saved && (
        <fieldset className="grid gap-x-4 gap-y-2 p-4 sm:grid-cols-2" aria-label={t('title')} disabled={save.isRunning}>
          {DEVICE_KINDS.map((k) => (
            <label key={k} className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" className="h-4 w-4 accent-[var(--color-accent)]" checked={kinds.includes(k)} onChange={(e) => toggle(k, e.target.checked)} />
              {t(`kind.${k}`)}
            </label>
          ))}
        </fieldset>
      )}
    </Card>
  )
}
