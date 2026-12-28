import { Crown } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import type { Agent } from '@/domain/models'
import { ChatComposer } from '@/features/chat/components/chat-composer'
import { NewChatPickers } from '@/features/chat/components/chat-pickers'
import { useChatPanel } from '@/features/chat/use-chat-panel'
import { agentOption } from '@/features/shared/options'
import { QueryState } from '@/features/shared/page'
import { PageGuide } from '@/features/shared/page-guide'
import { useProjectOptions } from '@/features/shared/use-project-options'
import { Combobox } from '@/ui/molecules'
import { useChatHome } from '../use-chat-home'
import { FirstSteps } from './first-steps'

/** Where the app opens: say what you need, and pick who works on it, where and on which model. */
export function ChatHomeScreen() {
  // Another link to this page (an agent's "New chat") starts it afresh.
  const { search } = useLocation()
  return <ChatHome key={search} />
}

/** The new chat itself; `agentId` picks who it starts with (the CEO Manager's own page). */
export function ChatHome({ agentId }: { agentId?: string }) {
  const home = useChatHome(agentId)
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-center px-4 py-8">
        <QueryState skeleton="chat" loading={home.loading} error={home.error} onRetry={home.retry}>
          {home.agent && <NewChat home={home} agent={home.agent} />}
        </QueryState>
      </div>
    </div>
  )
}

function NewChat({ home, agent }: { home: ReturnType<typeof useChatHome>; agent: Agent }) {
  const t = useTranslations('Home')
  const projectOptions = useProjectOptions()
  const panel = useChatPanel(agent, home.allProjects, home.isBoss, home.vm)
  const project = home.isBoss ? (
    <span className="flex h-8 items-center rounded-lg max-sm:h-11 max-sm:w-[calc(50%-0.25rem)] border border-line bg-surface-2 px-2.5 text-[12.5px] text-muted">{t('allProjects')}</span>
  ) : home.projects.length ? (
    <Combobox sheet aria-label={t('project')} size="sm" className="w-40 max-w-full max-sm:w-[calc(50%-0.25rem)]" value={home.project?.id ?? ''} onChange={home.setProject} options={projectOptions(home.projects)} />
  ) : null
  return (
    <>
      <h1 className="mb-3 flex items-center justify-center gap-2 text-center text-[24px] font-semibold tracking-tight">{t('title')} <PageGuide page="home" /></h1>
      <ChatComposer
        panel={panel}
        pickers={
          <>
            <NewChatPickers
              picks={home.vm.picks!}
              before={
                <>
                  <Combobox
                    sheet
                    aria-label={t('agent')}
                    size="sm"
                    className="w-44 max-w-full max-sm:w-[calc(50%-0.25rem)]"
                    value={agent.id}
                    onChange={home.setAgent}
                    options={[...(home.boss ? [{ ...agentOption(home.boss), label: t('ceo'), hint: undefined, icon: <Crown size={15} aria-hidden className="shrink-0 text-accent" /> }] : []), ...home.agents.map((a) => agentOption(a))]}
                  />
                  {project}
                </>
              }
            />
            {!home.isBoss && !home.projects.length && <p role="status" className="mt-1.5 px-1 text-[12.5px] text-warn">{t('noProject')}</p>}
          </>
        }
      />
      <FirstSteps />
    </>
  )
}
