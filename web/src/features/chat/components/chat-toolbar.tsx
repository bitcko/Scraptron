import { ChevronDown, ChevronUp, Maximize2, Minimize2, Plus } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { Agent } from '@/domain/models'
import { AgentAvatar } from '@/features/shared/status'
import { useProjectOptions } from '@/features/shared/use-project-options'
import { cn } from '@/lib/utils'
import { Button } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'
import { Combobox } from '@/ui/molecules'
import { AgentName } from '@/features/shared/agent-name'
import { STATUS_DOT, type ChatSize } from '../chat-panel-helpers'
import type { SideChat } from '../use-chat-view-model'

/** The chat window's top bar: the project and chat to show, a new chat, and folding or full screen. */
export function ChatToolbar({ agent, vm, size, resize, focusBox }: { agent: Agent; vm: SideChat; size: ChatSize; resize: (next: ChatSize) => void; focusBox: () => void }) {
  const projectOptions = useProjectOptions()
  const t = useTranslations()
  return (
    <div className="flex items-center gap-2 border-b border-line px-3 py-2">
      {size === 'max' && (
        <span className="flex min-w-0 shrink items-center gap-2 pr-1">
          <AgentAvatar agent={agent} size={26} />
          <AgentName agent={agent} className="text-[14px] font-semibold max-sm:hidden" />
        </span>
      )}
      {vm.setProjectId && (
        <Combobox aria-label={t('Chat.project')} size="sm" className="w-36 shrink-0" value={vm.projectId ?? ''} onChange={(v) => vm.setProjectId!(v)} options={projectOptions(vm.projects)} />
      )}
      <Combobox
        aria-label={t('Chat.history')}
        size="sm"
        className="min-w-0 flex-1"
        value={vm.sessionId ?? ''}
        onChange={(v) => { vm.selectSession(v || null); focusBox() }}
        searchable={vm.sessions.length > 5}
        options={[{ value: '', label: t('Chat.newChat') }, ...vm.sessions.map((x) => ({ value: x.id, label: x.title || t('Chat.untitled'), hint: timeAgo(x.updated_at) }))]}
      />
      <Button size="icon" variant="ghost" onClick={() => { vm.newChat(); if (size === 'min') resize('normal'); else focusBox() }} title={t('Chat.newChat')} aria-label={t('Chat.newChat')}><Plus size={16} /></Button>
      <span className="flex shrink-0 items-center" role="group" aria-label={t('Chat.window')}>
        {size === 'min' ? (
          <Button size="icon" variant="ghost" onClick={() => resize('normal')} title={t('Chat.restore')} aria-label={t('Chat.restore')}><ChevronDown size={16} /></Button>
        ) : (
          <Button size="icon" variant="ghost" onClick={() => resize('min')} title={t('Chat.minimize')} aria-label={t('Chat.minimize')}><ChevronUp size={16} /></Button>
        )}
        {size === 'max' ? (
          <Button size="icon" variant="ghost" onClick={() => resize('normal')} title={t('Chat.exitFullScreen')} aria-label={t('Chat.exitFullScreen')}><Minimize2 size={15} /></Button>
        ) : (
          <Button size="icon" variant="ghost" onClick={() => resize('max')} title={t('Chat.fullScreen')} aria-label={t('Chat.fullScreen')}><Maximize2 size={15} /></Button>
        )}
      </span>
    </div>
  )
}

/** The folded chat: one line saying what is going on; a click opens it again. */
export function ChatMinimizedBar({ name, vm, onRestore }: { name: string; vm: SideChat; onRestore: () => void }) {
  const t = useTranslations()
  const s = vm.session
  return (
    <button type="button" onClick={onRestore} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-left text-[12.5px] text-muted hover:bg-surface-2 hover:text-fg">
      {s && <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full', STATUS_DOT[s.status] ?? 'bg-muted')} />}
      <span className="min-w-0 flex-1 truncate">{vm.working ? t('Chat.minimizedWorking', { name }) : s?.title ? t('Chat.minimizedChat', { title: s.title }) : t('Chat.minimizedHint')}</span>
    </button>
  )
}
