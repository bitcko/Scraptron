import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import type { HistoryChat } from '@/domain/models'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { timeAgo } from '@/ui/format'
import { chatState, DOT } from '../group-chats'
import { useChatActions } from '../use-history'
import { ChatMenu } from './chat-menu'
import { ChatTitleInput } from './chat-title'

/** Chats on a page of their own: what each is doing, its name, a line about it, and when it last moved. */
export function ChatList({ chats, about, mayRename }: { chats: readonly HistoryChat[]; about: (c: HistoryChat) => string; mayRename: (c: HistoryChat) => boolean }) {
  return <ul className="divide-y divide-line">{chats.map((c) => <Row key={c.id} chat={c} about={about(c)} mayRename={mayRename(c)} />)}</ul>
}

function Row({ chat: c, about, mayRename }: { chat: HistoryChat; about: string; mayRename: boolean }) {
  const t = useTranslations()
  const { rename } = useChatActions()
  const [renaming, setRenaming] = useState(false)
  const title = c.title || t('Chat.untitled')
  const state = chatState(c)
  return (
    <li className="flex items-center gap-2 pr-2 hover:bg-surface-2">
      {renaming ? (
        <div className="flex-1 px-4 py-2.5"><ChatTitleInput className="h-8 w-full text-[13.5px]" title={title} onDone={(x) => { setRenaming(false); if (x) void rename.execute(c.id, x) }} /></div>
      ) : (
        <Link to={routes.chat(c.id)} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5">
          <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', DOT[state])} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13.5px] font-medium">{title}</span>
            <span className="block truncate text-[12px] text-muted">{about}</span>
          </span>
          <span className="shrink-0 text-right text-[12px] text-muted">
            {state !== 'quiet' && <span className="block">{t(`Nav.history.state.${state}`)}</span>}
            <time dateTime={c.updated_at} className="block">{timeAgo(c.updated_at)}</time>
          </span>
        </Link>
      )}
      <ChatMenu id={c.id} title={title} pinned={c.pinned} archived={c.archived} onRename={mayRename ? () => setRenaming(true) : undefined} className="h-8 w-8 max-sm:h-11 max-sm:w-11" />
    </li>
  )
}
