import { useTranslations } from 'use-intl'
import type { Agent, Project } from '@/domain/models'
import { cn } from '@/lib/utils'
import { useChatPanel } from '../use-chat-panel'
import { useChatViewModel } from '../use-chat-view-model'
import { ChatApps } from './chat-apps'
import { ChatChangesDialog } from './chat-changes-dialog'
import { ChatComposer, ChatReadOnlyNotice } from './chat-composer'
import { ChatMessageList } from './chat-message-list'
import { ChatPickers } from './chat-pickers'
import { ChatQueue } from './chat-queue'
import { ChatStatusBar } from './chat-status-bar'
import { ChatMinimizedBar, ChatToolbar } from './chat-toolbar'

/** Chat with one agent: messages stream in live; each new chat is a Claude Code session in its own worktree. */
export function ChatPanel({ agent, projects, fixedProjectId, className, manager = false, open, pickers = true }: { agent: Agent; projects: readonly Project[]; fixedProjectId?: string; className?: string; manager?: boolean; open?: { projectId?: string; sessionId?: string }; /** Off for the Product Owner and the Scrum Master: their settings decide. */ pickers?: boolean }) {
  const t = useTranslations()
  const vm = useChatViewModel(agent, projects, { fixedProjectId, manager, open, pickers })
  const panel = useChatPanel(agent, projects, manager, vm)
  const { name, size, resize } = panel
  const s = vm.session

  if (!manager && !vm.projects.length) return <p className={cn('p-4 text-[13px] text-muted', className)}>{t('Chat.noRepoProjects')}</p>

  return (
    <div
      data-chat-size={size}
      role={size === 'max' ? 'dialog' : undefined}
      aria-modal={size === 'max' ? true : undefined}
      aria-label={size === 'max' ? t('Chat.log', { name }) : undefined}
      onKeyDown={(e) => {
        // Escape leaves full screen, unless it closed a list or a dialog opened from the chat (those sit elsewhere in the page).
        if (e.key === 'Escape' && size === 'max' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) {
          e.preventDefault()
          resize('normal')
        }
      }}
      className={cn(
        'flex min-h-0 flex-col',
        className,
        size === 'min' && 'h-auto! max-h-none! min-h-0! flex-none!',
        size === 'max' && 'fixed! inset-0 z-40 h-dvh! max-h-none! min-h-0! w-auto! border-0! bg-surface shadow-2xl',
      )}
    >
      <ChatToolbar agent={agent} name={name} vm={vm} size={size} resize={resize} focusBox={panel.focusBox} />

      {size === 'min' ? (
        <ChatMinimizedBar name={name} vm={vm} onRestore={() => resize('normal')} />
      ) : (
        <>
          {s && <ChatStatusBar s={s} base={panel.base} manager={manager} aloud={panel.aloud} onChanges={() => { panel.setDiffOpen(true); vm.diff.refetch() }} />}
          <ChatMessageList panel={panel} agent={agent} projects={projects} fixedProjectId={fixedProjectId} manager={manager} />
          {vm.apps.length > 0 && <ChatApps vm={vm} />}
          {vm.queued.length > 0 && <ChatQueue vm={vm} name={name} focusBox={panel.focusBox} />}
          {vm.readOnly ? <ChatReadOnlyNotice author={panel.author} name={name} onNewChat={() => vm.newChat()} /> : <ChatComposer panel={panel} pickers={pickers && <ChatPickers agent={agent} vm={vm} />} />}
        </>
      )}

      <ChatChangesDialog panel={panel} />
    </div>
  )
}
