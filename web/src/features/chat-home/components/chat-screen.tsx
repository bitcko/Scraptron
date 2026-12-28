import { Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import type { Agent } from '@/domain/models'
import { displayName } from '@/domain/services'
import { ChatChangesDialog } from '@/features/chat/components/chat-changes-dialog'
import { ChatComposer, ChatReadOnlyNotice } from '@/features/chat/components/chat-composer'
import { ChatMessageList } from '@/features/chat/components/chat-message-list'
import { ChatPickers } from '@/features/chat/components/chat-pickers'
import { ChatQueue } from '@/features/chat/components/chat-queue'
import { ChatStatusBar } from '@/features/chat/components/chat-status-bar'
import { useChatPanel } from '@/features/chat/use-chat-panel'
import { ChatMenu } from '@/features/history/components/chat-menu'
import { ChatTitleInput } from '@/features/history/components/chat-title'
import { useChatActions } from '@/features/history/use-history'
import { QueryState } from '@/features/shared/page'
import { AgentAvatar } from '@/features/shared/status'
import { routes } from '@/lib/routes'
import { buttonLook } from '@/ui/atoms/button-look'
import { Empty } from '@/ui/molecules'
import { useChatScreen } from '../use-chat-screen'

/** Text at a comfortable width in the middle, while the scrollbar stays at the edge. */
const COLUMN = 'px-[max(1rem,calc((100%-50rem)/2))]'

/** One chat on the whole page. */
export function ChatScreen() {
  const { id = '' } = useParams()
  // A chat of its own each time: what you were typing, the scroll and the open dialog belong to one.
  return <OneChat key={id} id={id} />
}

function OneChat({ id }: { id: string }) {
  const t = useTranslations('Chat')
  const chat = useChatScreen(id)
  if (chat.missing)
    return (
      <div className="grid h-full place-items-center p-4">
        <Empty title={t('gone')} action={<Link to={routes.home} className={buttonLook({ variant: 'primary' })}>{t('newChat')}</Link>}>{t('goneBody')}</Empty>
      </div>
    )
  if (chat.loading || chat.error || !chat.agent)
    return <div className="p-4"><QueryState skeleton="chat" loading={chat.loading} error={chat.error} onRetry={chat.retry}>{null}</QueryState></div>
  return <Conversation chat={chat} agent={chat.agent} />
}

function Conversation({ chat, agent }: { chat: ReturnType<typeof useChatScreen>; agent: Agent }) {
  const { vm, isBoss, projects } = chat
  const panel = useChatPanel(agent, projects, isBoss, vm)
  const s = vm.session!
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ChatHeader chat={chat} agent={agent} />
      <ChatStatusBar s={s} base={panel.base} manager={isBoss} aloud={panel.aloud} onChanges={() => { panel.setDiffOpen(true); void vm.diff.refetch() }} />
      <ChatMessageList panel={panel} agent={agent} projects={projects} manager={isBoss} className={COLUMN} />
      <div className="mx-auto w-full max-w-[52rem]">
        {vm.queued.length > 0 && <ChatQueue vm={vm} name={panel.name} focusBox={panel.focusBox} />}
        {vm.readOnly ? <ChatReadOnlyNotice author={panel.author} name={panel.name} onNewChat={vm.newChat} /> : <ChatComposer panel={panel} pickers={!chat.assistant && <ChatPickers agent={agent} vm={vm} />} />}
      </div>
      <ChatChangesDialog panel={panel} />
    </div>
  )
}

/** The chat's name (click to change it), who it is with and where, and what you can do with it. */
function ChatHeader({ chat, agent }: { chat: ReturnType<typeof useChatScreen>; agent: Agent }) {
  const t = useTranslations('Chat')
  const { rename } = useChatActions()
  const [renaming, setRenaming] = useState(false)
  const s = chat.vm.session!
  const title = s.title || t('untitled')
  const name = displayName(agent)
  const mayRename = !chat.vm.readOnly
  return (
    <header className="flex shrink-0 items-center gap-2.5 border-b border-line px-3 py-2">
      <AgentAvatar agent={agent} size={30} />
      <div className="min-w-0 flex-1">
        {renaming ? (
          <ChatTitleInput className="h-6 w-full text-[14px] font-semibold" title={title} onDone={(x) => { setRenaming(false); if (x) void rename.execute(s.id, x) }} />
        ) : (
          <h1 className="flex min-w-0 text-[14.5px] leading-6 font-semibold">
            {mayRename ? (
              <button type="button" title={t('rename')} onClick={() => setRenaming(true)} className="group flex min-w-0 cursor-pointer items-center gap-1.5 rounded text-left hover:text-accent">
                <span className="truncate">{title}</span> <Pencil size={12} aria-hidden className="shrink-0 text-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
              </button>
            ) : (
              <span className="truncate">{title}</span>
            )}
          </h1>
        )}
        <p className="truncate text-[12px] text-muted">
          {chat.isBoss ? name : t.rich('with', {
            name,
            project: s.project_name,
            p: (c) => <Link to={routes.project(s.project_id!)} className="hover:text-fg hover:underline">{c}</Link>,
          })}
        </p>
      </div>
      <Link to={chat.newChatLink} aria-label={t('newChat')} title={t('newChat')} className={buttonLook({ variant: 'ghost', size: 'icon' })}><Plus size={16} aria-hidden /></Link>
      <ChatMenu id={s.id} title={title} pinned={!!s.pinned} archived={!!s.archived} onRename={mayRename ? () => setRenaming(true) : undefined} className="h-8 w-8" />
    </header>
  )
}
