import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import type { NewWorker } from '@/domain/models'
import { Button } from '@/ui/atoms'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { CopyLine } from './copy-line'
import { hasBuild, platformName, type Os } from './worker-platforms'

/** Shown once after adding a machine: the install commands for its system and its token, to copy. */
export function SecretDialog({ secret, networkOn, onClose }: { secret: NewWorker | null; networkOn: boolean; onClose: () => void }) {
  const t = useTranslations()
  const [os, setOs] = useState<Os>('unix')
  if (!secret) return null
  const lines = os === 'windows' ? secret.install_windows : secret.install
  const systems: { id: Os; label: string }[] = [
    { id: 'unix', label: t('Workers.osUnix') },
    { id: 'windows', label: t('Workers.osWindows') },
  ]
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('Workers.secretTitle', { name: secret.worker.name })} description={t('Workers.secretBody')} closeLabel={t('Common.close')} wide>
      <div className="flex flex-col gap-4">
        {secret.install.length > 0 ? (
          <div className="flex flex-col gap-2">
            <div role="tablist" aria-label={t('Workers.osLabel')} className="flex h-8 w-fit gap-1 rounded-lg border border-line bg-surface-2 p-0.5">
              {systems.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={os === s.id}
                  onClick={() => setOs(s.id)}
                  className="cursor-pointer rounded-md px-3 text-[13px] text-muted hover:text-fg aria-selected:bg-surface aria-selected:text-fg aria-selected:shadow-sm"
                >
                  {s.label}
                </button>
              ))}
            </div>
            <p className="text-[13px] font-medium">{os === 'windows' ? t('Workers.installStepWindows') : t('Workers.installStep')}</p>
            {lines.map((line, i) => (
              <CopyLine key={line} text={line} label={t('Workers.copyInstall', { n: i + 1 })} />
            ))}
            {secret.platforms.length > 0 && !hasBuild(secret.platforms, os) && (
              <p className="flex items-start gap-2 rounded-lg border border-line p-3 text-[13px]">
                <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" /> {t('Workers.noBuild', { system: os === 'windows' ? 'Windows' : 'Linux' })}
              </p>
            )}
            <p className="text-[12px] text-muted">{os === 'windows' ? t('Workers.installHintWindows') : t('Workers.installHint')}</p>
            {secret.platforms.length > 0 && <p className="text-[12px] text-muted">{t('Workers.builds', { list: secret.platforms.map(platformName).join(', ') })}</p>}
          </div>
        ) : (
          <p className="flex items-start gap-2 rounded-lg border border-line p-3 text-[13px]">
            <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" /> {networkOn ? t('Workers.noAddress') : t('Workers.networkFirst')}
          </p>
        )}
        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-medium">{t('Workers.tokenLabel')}</p>
          <CopyLine text={secret.token} label={t('Workers.copyToken')} />
        </div>
      </div>
      <DialogFooter>
        <Button variant="primary" onClick={onClose}>{t('Workers.done')}</Button>
      </DialogFooter>
    </Dialog>
  )
}
