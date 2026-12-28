import { Archive, ChevronRight, Pin } from 'lucide-react'
import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import type { HistoryChat } from '@/domain/models'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { errorMessage } from '@/ui/error-message'
import { SearchInput, Skeleton } from '@/ui/molecules'
import { chatState, DOT, GROUPINGS } from '../group-chats'
import { useChatActions, useSidebarHistory } from '../use-history'
import { ChatMenu } from './chat-menu'
import { ChatTitleInput } from './chat-title'

/** Your chats in the sidebar: pinned first, then by project or by agent, with a search over all of them. */
export function SidebarHistory() {
  const t = useTranslations('Nav.history')
  const tAll = useTranslations()
  const vm = useSidebarHistory()
  return (
    <section aria-label={t('title')} className="flex flex-col gap-2">
      <SearchInput value={vm.query} onChange={vm.setQuery} label={t('search')} inputClassName="text-[13px]" />
      <div className="flex h-6 max-lg:h-11 items-center gap-1 px-1 text-[12px] text-muted">
        {vm.archived ? <span className="flex-1 font-medium">{t('archived')}</span> : (
          <>
            <span id="history-by">{t('by')}</span>
            <span role="radiogroup" aria-labelledby="history-by" className="flex flex-1 gap-0.5">
              {GROUPINGS.map((g) => (
                <button key={g} type="button" role="radio" aria-checked={vm.by === g} onClick={() => vm.setBy(g)}
                  className={cn('cursor-pointer rounded-md px-1.5 py-0.5 max-lg:h-11 max-lg:px-3 hover:text-fg', vm.by === g && 'bg-fg/[0.07] font-medium text-fg')}>
                  {t(`by_${g}`)}
                </button>
              ))}
            </span>
          </>
        )}
        <button type="button" aria-pressed={vm.archived} aria-label={t('showArchived')} title={t('showArchived')} onClick={() => vm.setArchived(!vm.archived)}
          className={cn('grid h-6 w-6 max-lg:h-11 max-lg:w-11 cursor-pointer place-items-center rounded-md hover:bg-fg/[0.05] hover:text-fg', vm.archived && 'bg-fg/[0.07] text-fg')}>
          <Archive size={13} aria-hidden />
        </button>
      </div>
      {vm.loading && <div role="status" aria-label={tAll('Common.loading')} className="flex flex-col gap-2 px-1.5">{['w-3/4', 'w-1/2', 'w-4/5'].map((w) => <Skeleton key={w} className={cn('h-4', w)} />)}</div>}
      {!!vm.error && (
        <p role="alert" className="px-1.5 text-[12px] text-danger">
          {errorMessage(vm.error, tAll)} <button type="button" onClick={vm.retry} className="cursor-pointer font-medium underline">{tAll('Common.retry')}</button>
        </p>
      )}
      {vm.empty && !vm.error && <p className="px-1.5 text-[12.5px] text-muted">{vm.searching ? t('noneFound') : vm.archived ? t('noneArchived') : t('none')}</p>}
      {vm.pinned.length > 0 && (
        <div>
          <h3 className="flex h-7 items-center gap-1.5 px-1.5 text-[12px] font-semibold text-muted"><Pin size={12} aria-hidden /> {t('pinned')}</h3>
          <ul>{vm.pinned.map((c) => <ChatRow key={c.id} chat={c} who={vm.agentName(c)} />)}</ul>
        </div>
      )}
      {vm.groups.map((g) => {
        const open = vm.isOpen(g.key)
        return (
          <div key={g.key}>
            <h3>
              <button type="button" aria-expanded={open} onClick={() => vm.toggle(g.key)} className="flex h-7 w-full max-lg:h-11 cursor-pointer items-center gap-1 rounded-md px-1.5 text-left text-[12px] font-semibold text-muted hover:text-fg">
                <span className="min-w-0 flex-1 truncate">{g.name}</span>
                <ChevronRight size={12} aria-hidden className={cn('shrink-0 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-90')} />
              </button>
            </h3>
            {open && <ul>{g.chats.map((c) => <ChatRow key={c.id} chat={c} who={!c.project_id ? '' : vm.by === 'project' ? vm.agentName(c) : c.project_name} />)}</ul>}
          </div>
        )
      })}
      {vm.more && (
        <button type="button" disabled={vm.loadingMore} onClick={vm.loadMore} className="h-8 max-lg:h-11 cursor-pointer rounded-md px-1.5 text-left text-[12.5px] font-medium text-muted hover:bg-fg/[0.04] hover:text-fg">
          {vm.loadingMore ? tAll('Common.loading') : t('more')}
        </button>
      )}
    </section>
  )
}

/** One chat: what it is doing, its name, and who or where; its menu shows when you point at it or reach it by keyboard. */
function ChatRow({ chat: c, who }: { chat: HistoryChat; who: string }) {
  const t = useTranslations()
  const { rename } = useChatActions()
  const [renaming, setRenaming] = useState(false)
  const title = c.title || t('Chat.untitled')
  const state = chatState(c)
  if (renaming)
    return (
      <li className="flex h-8 items-center px-1">
        <ChatTitleInput className="h-7 text-[13px]" title={title} onDone={(x) => { setRenaming(false); if (x) void rename.execute(c.id, x) }} />
      </li>
    )
  return (
    <li className="group/row relative">
      <NavLink
        to={routes.chat(c.id)}
        title={who ? `${title} · ${who}` : title}
        className={({ isActive }) => cn('flex h-8 items-center gap-2 rounded-lg max-lg:h-11 max-lg:pr-12 pr-8 pl-1.5 text-[13px]', isActive ? 'bg-fg/[0.07] font-medium text-fg' : 'text-fg/85 hover:bg-fg/[0.04]')}
      >
        <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', DOT[state])} />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {state !== 'quiet' && <span className="sr-only">, {t(`Nav.history.state.${state}`)}</span>}
        {who && <span className="max-w-[38%] shrink-0 truncate text-[11.5px] text-muted"><span className="sr-only">, </span>{who}</span>}
      </NavLink>
      <ChatMenu id={c.id} title={title} pinned={c.pinned} archived={c.archived} onRename={() => setRenaming(true)}
        className="absolute top-1 right-1 max-lg:top-0 max-lg:right-0 max-lg:h-11 max-lg:w-11 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100" />
    </li>
  )
}
