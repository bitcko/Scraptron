import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { ChatHome } from '@/features/chat-home/components/chat-home-screen'
import { useBoss } from '@/features/chat-home/use-chat-home'
import { QueryState } from '@/features/shared/page'
import { routes } from '@/lib/routes'
import { usePlansOpen } from '../use-plans-open'
import { usePlansWaiting } from '../use-plans'
import { CeoActions } from './ceo-actions'
import { PlansPanel } from './plans-panel'

/**
 * The CEO Manager: your newest chat with it that has something waiting for you, else your newest one, else a new
 * one. The Plans panel opens too when something waits that isn't in that chat (its chat is gone, or another one).
 */
export function ManagerScreen() {
  const t = useTranslations('Manager')
  const { sessions } = useRepositories()
  const boss = useBoss()
  const waiting = usePlansWaiting()
  const chats = useQuery({ queryKey: ['history', 'ceo', boss.id], queryFn: async () => unwrap(await sessions.history({ mine: true, agent_id: boss.id, limit: 200 })).items, enabled: !!boss.id })
  const [picked, setPlans] = usePlansOpen()
  const [closed, setClosed] = useState(false)
  const loading = boss.loading || waiting.loading || (!!boss.id && chats.isPending)
  const error = boss.error ?? chats.error
  if (loading || error) return <div className="p-4"><QueryState skeleton="chat" loading={loading} error={error} onRetry={() => { boss.retry(); void chats.refetch() }}>{null}</QueryState></div>
  const chat = chats.data?.find((c) => waiting.chats.includes(c.id)) ?? chats.data?.[0]
  const elsewhere = waiting.chats.some((id) => id !== chat?.id)
  if (chat) return <Navigate to={`${routes.chat(chat.id)}${picked || elsewhere ? '?plans=1' : ''}`} replace />
  const plans = picked || (elsewhere && !closed)
  const show = (on: boolean) => { setClosed(!on); setPlans(on) }
  return (
    <div className="relative flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
          <h1 className="min-w-0 flex-1 truncate text-[14.5px] font-semibold">{t('title')}</h1>
          <CeoActions plansOpen={plans} onPlans={() => show(!plans)} />
        </header>
        <div className="min-h-0 flex-1"><ChatHome agentId={boss.id} /></div>
      </div>
      {plans && <PlansPanel onClose={() => show(false)} className="w-[400px] shrink-0 border-l border-line max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:w-auto max-lg:border-0" />}
    </div>
  )
}
