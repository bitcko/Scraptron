import { GitCommitHorizontal, GitMerge, GitPullRequest, Undo2 } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { Button } from '@/ui/atoms'
import { errorMessage } from '@/ui/error-message'
import { LoadingSkeleton } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import type { ChatPanelState } from '../use-chat-panel'

/** What the chat changed (the diff), with undo for a folder without git, or commit, pull request and merge for a branch. */
export function ChatChangesDialog({ panel }: { panel: ChatPanelState }) {
  const t = useTranslations()
  const { vm, name, git, base, mayUndo, mayBringHome } = panel
  const s = vm.session
  return (
    <Dialog open={panel.diffOpen} onOpenChange={panel.setDiffOpen} title={t('Chat.changesTitle', { name })} description={git ? s?.branch : t('Chat.sinceLastTurn')} closeLabel={t('Common.close')} wide>
      {vm.diff.isFetching ? (
        <LoadingSkeleton variant="lines" label={t('Common.loading')} />
      ) : vm.diff.error ? (
        <p className="text-danger">{errorMessage(vm.diff.error, t)}</p>
      ) : vm.diff.data && !vm.diff.data.ok ? (
        <p className="text-danger">{vm.diff.data.error}</p>
      ) : vm.diff.data && !vm.diff.data.patch ? (
        <p className="text-muted">{t('Chat.noChanges')}</p>
      ) : (
        <>
          <pre className="mb-3 overflow-x-auto font-mono text-[12px] text-muted">{vm.diff.data?.stat}</pre>
          <pre className="max-h-[60vh] overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-[12px] leading-relaxed">
            {vm.diff.data?.patch.split('\n').map((l, i) => (
              <div key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'text-ok' : l.startsWith('-') && !l.startsWith('---') ? 'text-danger' : l.startsWith('@@') ? 'text-accent' : ''}>{l || ' '}</div>
            ))}
          </pre>
        </>
      )}
      {mayUndo && (
        <DialogFooter>
          <Button variant="danger" onClick={panel.undo} loading={vm.undo.isRunning}>
            <Undo2 size={14} /> {t('Chat.undo')}
          </Button>
        </DialogFooter>
      )}
      {mayBringHome && vm.diff.data?.work?.dirty && (
        <p className="mt-3 text-[13px] text-warn">{t('Chat.uncommitted', { base })}</p>
      )}
      {mayBringHome && (
        <DialogFooter>
          {vm.diff.data?.work?.dirty && (
            <Button onClick={() => vm.commit.execute()} loading={vm.commit.isRunning} disabled={vm.merge.isRunning || vm.pullRequest.isRunning}>
              <GitCommitHorizontal size={14} /> {t('Review.commit')}
            </Button>
          )}
          <Button onClick={() => vm.pullRequest.execute()} loading={vm.pullRequest.isRunning} disabled={vm.merge.isRunning}>
            <GitPullRequest size={14} /> {s?.pr_url ? t('Chat.pullRequestAgain') : t('Chat.openPullRequest')}
          </Button>
          <Button variant="primary" onClick={panel.merge} loading={vm.merge.isRunning} disabled={vm.pullRequest.isRunning}>
            <GitMerge size={14} /> {t('Chat.merge', { base })}
          </Button>
        </DialogFooter>
      )}
    </Dialog>
  )
}
