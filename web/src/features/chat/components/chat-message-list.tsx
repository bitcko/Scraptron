import { ArrowDown } from 'lucide-react'
import { Fragment, useEffect, useRef, type ReactNode } from 'react'
import { useTranslations } from 'use-intl'
import type { Agent, Project, SessionMessage } from '@/domain/models'
import { AgentAvatar } from '@/features/shared/status'
import { cn } from '@/lib/utils'
import { Markdown } from '@/ui/markdown'
import { LoadingSkeleton } from '@/ui/molecules'
import { sideOf } from '../chat-panel-helpers'
import type { ChatPanelState } from '../use-chat-panel'
import { MessageBody, MessageHeader } from './chat-message'

/** Something shown between the messages, by its time (a plan the CEO Manager proposed). */
export interface ChatCard {
  id: string
  at: string
  card: ReactNode
}
const NO_CARDS: readonly ChatCard[] = []

type Row = { m: SessionMessage; i: number; card?: undefined } | { card: ChatCard; m?: undefined; i?: undefined }

/** Messages and cards in one line of time; a card goes after the messages from before it. */
function placed(messages: readonly SessionMessage[], cards: readonly ChatCard[]): Row[] {
  const time = (at: string) => new Date(at).getTime()
  const left = [...cards].sort((a, b) => time(a.at) - time(b.at))
  const rows: Row[] = []
  messages.forEach((m, i) => {
    while (left.length && time(left[0]!.at) < time(m.created_at)) rows.push({ card: left.shift()! })
    rows.push({ m, i })
  })
  return [...rows, ...left.map((card) => ({ card }))]
}

/**
 * The conversation: a greeting before the first message, the messages with a name line per run, the reply as it
 * streams in, a working indicator, and a button back to the newest message when you have scrolled up.
 */
export function ChatMessageList({ panel, agent, projects, fixedProjectId, manager, className, cards = NO_CARDS }: { panel: ChatPanelState; agent: Agent; projects: readonly Project[]; fixedProjectId?: string; manager: boolean; className?: string; cards?: readonly ChatCard[] }) {
  const t = useTranslations()
  const { vm, name, author } = panel
  const s = vm.session
  // Whatever makes the conversation longer (a plan, a picture, a font arriving late) keeps you at the newest
  // message while you are there.
  const content = useRef<HTMLDivElement>(null)
  const follow = useRef(() => {})
  useEffect(() => {
    follow.current = () => { if (panel.atBottom) panel.toBottom() }
  })
  useEffect(() => {
    if (!content.current || typeof ResizeObserver === 'undefined') return
    const grown = new ResizeObserver(() => follow.current())
    grown.observe(content.current)
    return () => grown.disconnect()
  }, [])
  const top = useRef(0)
  const header = (side: 'me' | 'agent', at: string) => <MessageHeader side={side} at={at} agent={agent} name={name} author={author} />
  const body = (m: SessionMessage) => (
    <MessageBody m={m} fileUrl={panel.files.fileUrl} pictureUrl={panel.vm.pictureUrl} lastId={panel.lastId} lastTodos={panel.lastTodos} lastUser={panel.lastUser} canAnswer={panel.canAnswer} answer={panel.answer} />
  )
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={panel.scroller}
        onScroll={(e) => {
          const el = e.currentTarget
          // Only scrolling up leaves the newest: a longer conversation alone doesn't.
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) panel.setAtBottom(true)
          else if (el.scrollTop < top.current) panel.setAtBottom(false)
          top.current = el.scrollTop
        }}
        className={cn('min-h-0 flex-1 overflow-y-auto px-4 py-4', className)}
        aria-live="polite"
        role="log"
        aria-label={t('Chat.log', { name })}
      >
        <div ref={content} className="flex min-h-full flex-col gap-1.5">
        {!s && !vm.loading && (
          <div className="m-auto flex max-w-xs flex-col items-center gap-2 text-center text-[13px] text-muted">
            <AgentAvatar agent={agent} size={48} />
            <p className="text-[15px] font-semibold text-fg">{t('Chat.hello', { name })}</p>
            <p>{manager ? t('Manager.helloBody') : t('Chat.helloBody', { tool: t(`Status.${agent.provider}`), kind: projects.find((p) => p.id === (fixedProjectId ?? vm.projectId))?.workspace_kind ?? 'git' })}</p>
          </div>
        )}
        {vm.loading && <LoadingSkeleton variant="chat" label={t('Common.loading')} />}
        {s && placed(s.messages, cards).map(({ m, i, card }) => {
          if (card) return <div key={card.id} className="my-1 w-full max-w-xl pl-8 max-sm:pl-0">{card.card}</div>
          const side = sideOf(m)
          const before = i > 0 ? sideOf(s.messages[i - 1]!) : null
          const head = side !== 'other' && side !== before ? header(side, m.created_at) : null
          return (
            <Fragment key={m.id}>
              {head}
              {side === 'agent' ? <div className="flex flex-col pl-8">{body(m)}</div> : body(m)}
            </Fragment>
          )
        })}
        {panel.agentHeaderForLive && s && header('agent', s.updated_at)}
        {s?.live && (
          <div className="flex flex-col pl-8">
            <div className="max-w-full self-start rounded-2xl rounded-tl-md bg-surface-2 px-3.5 py-2.5 text-[14px] leading-relaxed">
              <Markdown text={s.live} />
              <span aria-hidden className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-accent align-middle" />
            </div>
          </div>
        )}
        {vm.working && !s?.live && (
          <div className="flex items-center gap-2 pl-8 text-[13px] text-muted">
            <span aria-hidden className="flex gap-1">
              {[0, 150, 300].map((d) => <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted motion-reduce:animate-none" style={{ animationDelay: `${d}ms` }} />)}
            </span>
            <span role="status">{s?.status === 'starting' ? t('Chat.starting', { name }) : t('Chat.working', { name })}</span>
          </div>
        )}
        </div>
      </div>
      {!panel.atBottom && s && (
        <button
          type="button"
          onClick={() => { panel.setAtBottom(true); panel.toBottom(true) }}
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 cursor-pointer items-center gap-1 rounded-full border border-line bg-surface px-3 py-1 text-[12px] font-medium shadow-md hover:bg-surface-2"
        >
          <ArrowDown size={13} /> {t('Chat.latest')}
        </button>
      )}
    </div>
  )
}
