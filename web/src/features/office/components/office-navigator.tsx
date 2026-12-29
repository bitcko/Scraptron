import { useTranslations } from 'use-intl'
import type { Agent } from '@/domain/models'
import type { AgentState } from '@/domain/services'
import { AgentAvatar, AgentStateDot } from '@/features/shared/status'
import { cn } from '@/lib/utils'
import { AgentName } from '@/features/shared/agent-name'

/** A place the camera can fly to, with the people found there (the manager on the deck, a team in its room). */
export type NavPlace = { id: string; name: string; color: string; agents: Agent[] }

/**
 * The office as a tree, like a studio app's scene outline: each place, and under it who works there with their state.
 * A place flies the camera there; a person opens their panel.
 */
export function OfficeNavigator({ places, here, selected, stateOf, onGo, onPick }: {
  places: NavPlace[]
  here: string
  selected: string | null
  stateOf: (id: string) => AgentState
  onGo: (id: string) => void
  onPick: (id: string) => void
}) {
  const t = useTranslations('Office')
  return (
    <nav aria-label={t('navigator')}>
      <ul className="flex flex-col gap-0.5">
        {places.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => onGo(p.id)} aria-current={here === p.id ? 'location' : undefined}
              className={cn('flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium', here === p.id ? 'bg-accent-soft text-accent' : 'text-fg hover:bg-surface-2')}>
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: p.color }} />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              {p.agents.length > 0 && <span className="text-[11.5px] font-normal text-muted">{p.agents.length}</span>}
            </button>
            {p.agents.length > 0 && (
              <ul className="mt-0.5 mb-1 ml-3.5 flex flex-col gap-px border-l border-line pl-2">
                {p.agents.map((a) => (
                  <li key={a.id}>
                    <button type="button" onClick={() => onPick(a.id)} aria-current={selected === a.id ? 'true' : undefined}
                      className={cn('flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left', selected === a.id ? 'bg-surface-2 text-fg' : 'text-fg/90 hover:bg-surface-2')}>
                      <AgentAvatar agent={a} size={20} />
                      <AgentName agent={a} className="flex-1 text-[12.5px]" />
                      <AgentStateDot state={stateOf(a.id)} className="h-1.5 w-1.5 ring-0" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </nav>
  )
}
