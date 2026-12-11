import { ExternalLink, FileDiff, GitBranch, GitMerge, GitPullRequest, KeyRound, ListChecks, Server, Volume2, VolumeX } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { SessionDetail } from '@/domain/models'
import { cn } from '@/lib/utils'
import { Button } from '@/ui/atoms'
import { STATUS_DOT } from '../chat-panel-helpers'

/** The line under the top bar: the chat's status, task, machine, account, branch, cost, reading aloud and Changes. */
export function ChatStatusBar({ s, base, manager, aloud, onChanges }: { s: SessionDetail; base: string; manager: boolean; aloud: { supported: boolean; on: boolean; toggle: () => void }; onChanges: () => void }) {
  const t = useTranslations()
  return (
    <div className="flex min-w-0 items-center gap-x-3 overflow-hidden border-b border-line bg-surface-2/50 px-3 py-1 text-[12px] text-muted">
      {s.asleep && s.status === 'idle' ? (
        <span className="flex shrink-0 items-center gap-1.5 font-medium text-fg" title={t('Chat.asleepHint')}>
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-muted" />
          {t('Chat.status.asleep')}
        </span>
      ) : (
        <span className="flex shrink-0 items-center gap-1.5 font-medium text-fg">
          <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', STATUS_DOT[s.status] ?? 'bg-muted')} />
          {t(`Chat.status.${s.status}`)}
        </span>
      )}
      {s.task_title && <span className="flex min-w-0 shrink items-center gap-1" title={`${t('Chat.task')} ${s.task_title}`}><ListChecks size={12} aria-hidden className="shrink-0" /> <span className="truncate">{s.task_title}</span></span>}
      {s.worker_name && <span className="meta flex min-w-0 shrink items-center gap-1" title={`${t('Chat.worker')} ${s.worker_name}`}><Server size={12} aria-hidden className="shrink-0" /> <span className="truncate">{s.worker_name}</span></span>}
      {s.account_label && <span className="meta flex max-w-[9rem] shrink-0 items-center gap-1" title={t('Chat.account', { label: s.account_label })}><KeyRound size={12} aria-hidden className="shrink-0" /> <span className="truncate">{s.account_label}</span></span>}
      {s.branch && <span className="meta flex min-w-[4.5rem] shrink items-center gap-1" title={s.branch}><GitBranch size={12} aria-hidden className="shrink-0" /> <span className="truncate">{s.branch}</span></span>}
      {s.cost_usd > 0 && <span className="meta shrink-0">${s.cost_usd.toFixed(2)}</span>}
      {s.merged_at && <span className="flex shrink-0 items-center gap-1 text-ok"><GitMerge size={12} aria-hidden /> {t('Chat.merged', { base })}</span>}
      {s.pr_url && (
        <a href={s.pr_url} target="_blank" rel="noopener noreferrer" className="flex shrink-0 items-center gap-1 text-accent hover:underline">
          <GitPullRequest size={12} aria-hidden /> {t('Chat.pullRequest')} <ExternalLink size={11} aria-hidden />
        </a>
      )}
      {aloud.supported && (
        <button
          type="button"
          aria-pressed={aloud.on}
          aria-label={t('Voice.readAloud')}
          title={aloud.on ? t('Voice.readAloudOff') : t('Voice.readAloud')}
          onClick={aloud.toggle}
          className={cn('ml-auto flex h-6 shrink-0 cursor-pointer items-center rounded px-1.5 hover:bg-surface hover:text-fg', aloud.on ? 'text-accent' : 'text-muted')}
        >
          {aloud.on ? <Volume2 size={14} aria-hidden /> : <VolumeX size={14} aria-hidden />}
        </button>
      )}
      {s.worktree && !manager && (
        <Button size="sm" variant="ghost" className={cn('h-6 shrink-0 px-2 text-[12px]', !aloud.supported && 'ml-auto')} title={t('Chat.changes')} onClick={onChanges}>
          <FileDiff size={13} /> {t('Chat.changes')}
        </Button>
      )}
    </div>
  )
}
