import { Archive, MessagesSquare, Plus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { useMe } from '@/features/auth/use-auth'
import { QueryState } from '@/features/shared/page'
import { routes } from '@/lib/routes'
import { Button } from '@/ui/atoms'
import { buttonLook } from '@/ui/atoms/button-look'
import { Card, Combobox, Empty, LoadMore, SearchInput } from '@/ui/molecules'
import { useAgentLabel } from '@/features/shared/use-agent-label'
import { useAgentNames } from '../use-history'
import { STATES, useProjectChats, type State } from '../use-project-chats'
import { ChatList } from './chat-list'

const FILTER = 'w-40 max-sm:w-[calc(50%-0.25rem)]'

/** A project's chats, from everyone on it: filters, a search, and a new one. */
export function ProjectChats({ projectId, canStart }: { projectId: string; canStart: boolean }) {
  const t = useTranslations('ProjectChats')
  const agentLabel = useAgentLabel()
  const chat = useTranslations('Chat')
  const history = useTranslations('Nav.history')
  const me = useMe()
  const agentName = useAgentNames()
  const vm = useProjectChats(projectId)
  const mine = (id?: string | null) => !id || id === me?.id
  const named = (all: string, list: readonly { id: string; name: string }[]) => [{ value: '', label: all }, ...list.map((x) => ({ value: x.id, label: x.name }))]
  const stateName = (s: State) => (s === 'stopped' ? t('stopped') : history(`state.${s}`))
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput className="w-56 max-sm:w-full" value={vm.query} onChange={vm.setQuery} label={t('search')} placeholder={history('search')} />
        <Combobox sheet size="sm" className={FILTER} aria-label={t('agent')} value={vm.picks.agent} onChange={(agent) => vm.pick({ agent })} options={named(t('anyAgent'), vm.choices.agents.map((a) => ({ id: a.id, name: agentLabel(a.id, a.name) ?? a.name })))} />
        <Combobox sheet size="sm" className={FILTER} aria-label={t('person')} value={vm.picks.person} onChange={(person) => vm.pick({ person })} options={named(t('anyone'), vm.choices.people)} />
        <Combobox sheet size="sm" className={FILTER} aria-label={t('worker')} value={vm.picks.worker} onChange={(worker) => vm.pick({ worker })} options={named(t('anyWorker'), vm.choices.workers)} />
        <Combobox sheet searchable={false} size="sm" className={FILTER} aria-label={t('status')} value={vm.picks.state} onChange={(s) => vm.pick({ state: s as State | '' })}
          options={[{ value: '', label: t('anyStatus') }, ...(Object.keys(STATES) as State[]).map((s) => ({ value: s, label: stateName(s) }))]} />
        <Button size="sm" variant={vm.archived ? 'secondary' : 'ghost'} aria-pressed={vm.archived} className="max-sm:h-11" onClick={() => vm.setArchived(!vm.archived)}><Archive size={14} aria-hidden /> {t('archived')}</Button>
        {canStart && <Link to={routes.newChatIn(projectId)} className={buttonLook({ variant: 'primary', size: 'sm', className: 'ml-auto max-sm:h-11' })}><Plus size={15} aria-hidden /> {chat('newChat')}</Link>}
      </div>
      <Card className="overflow-hidden">
        <QueryState skeleton="lines" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
          {vm.items.length > 0 ? (
            <ChatList chats={vm.items} mayRename={(c) => canStart && mine(c.user_id)} about={(c) => [agentName(c), mine(c.user_id) ? t('you') : c.user_name, c.worker_name].filter(Boolean).join(' · ')} />
          ) : vm.narrowed ? (
            <Empty icon={<MessagesSquare size={24} />} title={t('noneFound')} action={<Button size="sm" onClick={vm.clear}>{t('clear')}</Button>} />
          ) : (
            <Empty icon={<MessagesSquare size={24} />} title={vm.archived ? t('noneArchived') : t('none')}>{!vm.archived && t('noneBody')}</Empty>
          )}
          <LoadMore className="border-t border-line" shown={vm.items.length} more={vm.more} loading={vm.loadingMore} onMore={vm.loadMore} />
        </QueryState>
      </Card>
    </>
  )
}
