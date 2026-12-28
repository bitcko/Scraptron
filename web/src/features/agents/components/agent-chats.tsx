import { useTranslations } from 'use-intl'
import type { Agent } from '@/domain/models'
import { displayName } from '@/domain/services'
import { useMe } from '@/features/auth/use-auth'
import { ChatList } from '@/features/history/components/chat-list'
import { useHistory } from '@/features/history/use-history'
import { QueryState } from '@/features/shared/page'
import { Card, CardHeader, LoadMore } from '@/ui/molecules'

/** The chats with one agent that you may see: yours, and your teammates' on projects you share. */
export function AgentChats({ agent }: { agent: Agent }) {
  const t = useTranslations('Agents')
  const me = useMe()
  const chats = useHistory({ agent_id: agent.id, limit: 10 })
  const mine = (id?: string | null) => !id || id === me?.id
  return (
    <Card>
      <CardHeader title={t('chats')} />
      <QueryState skeleton="lines" loading={chats.loading} error={chats.error} onRetry={chats.retry}>
        {chats.items.length === 0 ? <p className="px-4 py-3 text-[13px] text-muted">{t('noChats', { name: displayName(agent) })}</p> : <ChatList chats={chats.items} mayRename={(c) => mine(c.user_id)} about={(c) => [c.project_name, mine(c.user_id) ? '' : c.user_name, c.worker_name].filter(Boolean).join(' · ')} />}
        <LoadMore className="border-t border-line" shown={chats.items.length} more={chats.more} loading={chats.loadingMore} onMore={chats.loadMore} />
      </QueryState>
    </Card>
  )
}
