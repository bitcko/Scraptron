import { Network, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import type { WorkerNetwork } from '@/domain/models'
import { Badge, Button, Input } from '@/ui/atoms'
import { BesideField, Card, Field } from '@/ui/molecules'

/** Whether other machines can reach this server to join as workers, and the address it listens on. */
export function NetworkCard({ network, busy, onSet }: { network: WorkerNetwork | null; busy: boolean; onSet: (on: boolean, address?: string) => void }) {
  const t = useTranslations('Workers')
  const [address, setAddress] = useState('')
  // Show the saved address whenever it changes.
  const [shown, setShown] = useState<string | null>(null)
  if (network && network.address !== shown) {
    setShown(network.address)
    setAddress(network.address)
  }
  if (!network) return null
  if (network.hosted)
    return (
      <Card className="mb-4 flex items-start gap-3 p-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted"><Network size={20} /></span>
        <div>
          <h2 className="font-semibold">{t('hostedTitle')}</h2>
          <p className="text-[13px] text-muted">{t('hostedBody', { url: network.address })}</p>
        </div>
      </Card>
    )
  return (
    <Card className="mb-4 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted"><Network size={20} /></span>
        <div className="min-w-60 flex-1">
          <h2 className="font-semibold">{t('networkTitle')}</h2>
          <p className="text-[13px] text-muted">{network.enabled ? t('networkOnBody') : t('networkOffBody')}</p>
        </div>
        <Badge tone={network.enabled ? 'green' : 'slate'}>{network.enabled ? t('listening') : t('off')}</Badge>
      </div>
      <div className="mt-3 flex flex-wrap items-start gap-3">
        <Field label={t('address')} hint={t('addressHint')} className="w-64">
          <Input value={address} disabled={network.enabled} onChange={(e) => setAddress(e.target.value)} className="font-mono" />
        </Field>
        <BesideField>
          <Button variant={network.enabled ? 'secondary' : 'primary'} disabled={busy} onClick={() => onSet(!network.enabled, network.enabled ? undefined : address.trim())}>
            {network.enabled ? t('turnOff') : t('turnOn')}
          </Button>
        </BesideField>
      </div>
      {network.enabled && network.urls.length > 0 && (
        <p className="mt-3 text-[13px]">
          {t('reachAt')}{' '}
          {network.urls.map((u) => (
            <code key={u} className="mr-2 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[12px]">{u}</code>
          ))}
        </p>
      )}
      <p className="mt-3 flex items-start gap-2 text-[12px] text-muted">
        <TriangleAlert size={14} className="mt-0.5 shrink-0 text-warn" /> {t('networkWarning')}
      </p>
    </Card>
  )
}
