import { useTranslations } from 'use-intl'
import type { Worker } from '@/domain/models'

const ALL = ['browser', 'node', 'simulators', 'idb', 'android'] as const

/** What agents can use on a machine to build and try apps, what is missing and how to get it, and whether they may. */
export function WorkerDevTools({ worker: w }: { worker: Worker }) {
  const t = useTranslations('Workers')
  // A worker that never connected, or is too old to say.
  if (!w.tools.dev) return null
  const has = new Map(w.tools.dev.map((d) => [d.id, d.version]))
  const mac = w.os === 'macos'
  const missing = ALL.filter((id) => !has.has(id) && (mac || (id !== 'simulators' && id !== 'idb')) && !(id === 'idb' && !has.has('simulators')))
  return (
    <div className="mt-1 text-[12px] text-muted">
      <p>
        <span className="font-medium text-fg">{t('devTools')}:</span>{' '}
        {w.allow_machine ? ALL.filter((id) => has.has(id)).map((id) => [t(`dev.${id}`), has.get(id)].filter(Boolean).join(' ')).join(', ') || t('devNone') : t('devOff')}
      </p>
      {w.allow_machine && missing.length > 0 && (
        <ul className="mt-0.5 list-disc pl-4">
          {missing.map((id) => <li key={id}>{t(`devMissing.${id}`)}</li>)}
        </ul>
      )}
    </div>
  )
}
