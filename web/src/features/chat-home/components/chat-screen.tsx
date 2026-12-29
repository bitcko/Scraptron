import { Pencil, Plus } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useParams } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import type { Agent } from '@/domain/models'
import { nameWithRole } from '@/domain/services'
import { ChatChangesDialog } from '@/features/chat/components/chat-changes-dialog'
import { ChatComposer, ChatReadOnlyNotice } from '@/features/chat/components/chat-composer'
import { ChatApps } from '@/features/chat/components/chat-apps'
import { ChatMessageList } from '@/features/chat/components/chat-message-list'
import { ChatPickers } from '@/features/chat/components/chat-pickers'
import { ChatQueue } from '@/features/chat/components/chat-queue'
import { ChatStatusBar } from '@/features/chat/components/chat-status-bar'
import { useChatPanel } from '@/features/chat/use-chat-panel'
import { ChatMenu } from '@/features/history/components/chat-menu'
import { ChatTitleInput } from '@/features/history/components/chat-title'
import { useChatActions } from '@/features/history/use-history'
import { ChangeInChat, PlanInChat } from '@/features/manager/components/chat-plans'
import { CeoActions } from '@/features/manager/components/ceo-actions'
import { PlansPanel } from '@/features/manager/components/plans-panel'
import { useChatPlans } from '@/features/manager/use-plans'
import { usePlansOpen } from '@/features/manager/use-plans-open'
import { QueryState } from '@/features/shared/page'
import { AgentAvatar } from '@/features/shared/status'
import { useCatalog } from '@/features/shared/use-action'
import { useTopBar } from '@/features/shell/top-bar'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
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
  const catalog = useCatalog()
  const proposed = useChatPlans(s.id, isBoss)
  const [plansOpen, setPlansOpen] = usePlansOpen()
  const cards = [
    ...proposed.plans.map((p) => ({ id: p.id, at: p.created_at, card: <PlanInChat plan={p} agents={catalog.agents} /> })),
    ...proposed.changes.map((c) => ({ id: c.id, at: c.created_at, card: <ChangeInChat change={c} /> })),
  ]
  const conversation = (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <ChatHeader chat={chat} agent={agent} actions={isBoss && <CeoActions plansOpen={plansOpen} onPlans={() => setPlansOpen(!plansOpen)} />} />
      <ChatStatusBar s={s} base={panel.base} manager={isBoss} aloud={panel.aloud} onChanges={() => { panel.setDiffOpen(true); void vm.diff.refetch() }} />
      <ChatMessageList panel={panel} agent={agent} projects={projects} manager={isBoss} className={COLUMN} cards={cards} />
      <div className="mx-auto w-full max-w-[52rem]">
        {vm.apps.length > 0 && <ChatApps vm={vm} />}
        {vm.queued.length > 0 && <ChatQueue vm={vm} name={panel.name} focusBox={panel.focusBox} />}
        {vm.readOnly ? <ChatReadOnlyNotice author={panel.author} name={panel.name} onNewChat={vm.newChat} /> : <ChatComposer panel={panel} pickers={!chat.assistant && <ChatPickers agent={agent} vm={vm} />} />}
      </div>
      <ChatChangesDialog panel={panel} />
    </div>
  )
  return (
    <div className="relative flex h-full min-h-0">
      {conversation}
      {isBoss && plansOpen && <PlansPanel onClose={() => setPlansOpen(false)} className="w-[400px] shrink-0 border-l border-line max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:w-auto max-lg:border-0" />}
    </div>
  )
}

/** The chat's name (click to change it), who it is with and where, and what you can do with it. */
function ChatHeader({ chat, agent, actions }: { chat: ReturnType<typeof useChatScreen>; agent: Agent; actions?: ReactNode }) {
  const t = useTranslations('Chat')
  const { rename } = useChatActions()
  const bar = useTopBar()
  const [renaming, setRenaming] = useState(false)
  const s = chat.vm.session!
  const title = s.title || t('untitled')
  const name = nameWithRole(agent)
  const mayRename = !chat.vm.readOnly
  const parts = (
    <>
      <span className={cn('shrink-0', bar && 'mr-1.5')}><AgentAvatar agent={agent} size={30} /></span>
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
      {actions}
      <Link to={chat.newChatLink} aria-label={t('newChat')} title={t('newChat')} className={buttonLook({ variant: 'ghost', size: 'icon', className: 'max-lg:h-11 max-lg:w-9' })}><Plus size={16} aria-hidden /></Link>
      <ChatMenu id={s.id} title={title} pinned={!!s.pinned} archived={!!s.archived} onRename={mayRename ? () => setRenaming(true) : undefined} className="h-8 w-8 max-lg:h-11 max-lg:w-11" />
    </>
  )
  return bar
    ? createPortal(<div className="flex min-w-0 flex-1 items-center gap-0.5">{parts}</div>, bar)
    : <header className="flex shrink-0 items-center gap-2.5 border-b border-line px-3 py-2">{parts}</header>
}
