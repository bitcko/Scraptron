import { Check, KeyRound, LogOut, Pencil, Server, Share2, Trash2, X } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { PROVIDERS, type Worker } from '@/domain/models'
import { isOwnWorker } from '@/domain/services'
import { SharedBadge, ShareSummary } from '@/features/people/share-dialog'
import { Badge, Button } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'
import { Card } from '@/ui/molecules'
import { MissingTools } from './missing-tools'
import { WorkerAccounts } from './worker-accounts'
import { WorkerDevTools } from './worker-dev-tools'

/** One machine: its status, tools, local models and speech, what to install, its accounts, and what you may do with it. */
export function WorkerCard({ w, onEdit, onRotate, onRemove, onShare, onLeave }: { w: Worker; onEdit: () => void; onRotate: () => void; onRemove: () => void; onShare?: () => void; onLeave: () => void }) {
  const t = useTranslations('Workers')
  const ts = useTranslations('Share')
  const mine = w.mine !== false
  // An admin manages everyone's machines, but only a machine's owner shares it.
  const own = isOwnWorker(w)
  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted"><Server size={20} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{w.name}</h2>
          <p className="text-[12px] text-muted">
            {w.os || t('neverConnected')}
            {w.version ? ` · ${t('version', { v: w.version })}` : ''}
            {w.last_seen ? ` · ${t('seen', { when: timeAgo(w.last_seen) })}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5">
          <SharedBadge worker={w} />
          {w.is_local && mine && <Badge tone="violet">{t('local')}</Badge>}
          {w.update && (
            <span title={t(w.update === 'updating' ? 'updatingHint' : 'updateReadyHint')}>
              <Badge tone={w.update === 'updating' ? 'amber' : 'blue'}>{t(w.update === 'updating' ? 'updating' : 'updateReady')}</Badge>
            </span>
          )}
          <Badge tone={w.online ? 'green' : 'slate'}>{w.online ? t('online') : t('offline')}</Badge>
        </div>
      </div>
      <ul className="mt-4 divide-y divide-line rounded-lg border border-line text-[13px]">
        {[...PROVIDERS, 'git' as const].map((tool) => {
          const v = w.tools[tool]
          return (
            <li key={tool} className="flex items-center gap-2 px-3 py-2">
              {v ? <Check size={15} className="text-ok" /> : <X size={15} className="text-muted" />}
              <span className="font-medium">{t(`tool.${tool}`)}</span>
              <span className="ml-auto truncate text-muted">{v ?? (w.os ? t(`missing.${tool}`) : '—')}</span>
            </li>
          )
        })}
      </ul>
      <p className="mt-2 text-[12px] text-muted">
        <span className="font-medium text-fg">{t('localModels')}:</span>{' '}
        {w.tools.local?.length ? w.tools.local.map((m) => `${m.name} (${m.provider === 'lmstudio' ? 'LM Studio' : 'Ollama'})`).join(', ') : t('noLocal')}
      </p>
      <p className="mt-1 text-[12px] text-muted">
        <span className="font-medium text-fg">{t('speech')}:</span>{' '}
        {w.tools.speech ? (w.tools.speech.model ? `${w.tools.speech.engine} (${w.tools.speech.model})` : w.tools.speech.engine) : t('noSpeech')}
      </p>
      <WorkerDevTools worker={w} />
      {mine && <MissingTools worker={w} />}
      {own && <WorkerAccounts worker={w} />}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <p className="mr-auto text-[12px] text-muted">
          {t('load', { n: w.running, max: w.max_sessions })}
          {w.share && <span className="block"><ShareSummary share={w.share} /></span>}
        </p>
        {!mine && (
          <Button onClick={onLeave} aria-label={ts('leaveLabel', { name: w.name })}>
            <LogOut size={14} /> {ts('leave')}
          </Button>
        )}
        {own && onShare && (
          <Button onClick={onShare} aria-label={ts('shareLabel', { name: w.name })}>
            <Share2 size={14} /> {ts('share')}
          </Button>
        )}
        {mine && (
          <Button onClick={onEdit} aria-label={t('editLabel', { name: w.name })}>
            <Pencil size={14} /> {t('edit')}
          </Button>
        )}
        {mine && !w.is_local && (
          <>
            <Button onClick={onRotate} aria-label={t('rotateLabel', { name: w.name })}>
              <KeyRound size={14} /> {t('rotate')}
            </Button>
            <Button variant="danger" onClick={onRemove} aria-label={t('removeLabel', { name: w.name })}>
              <Trash2 size={14} />
            </Button>
          </>
        )}
      </div>
    </Card>
  )
}
