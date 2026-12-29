import type { Agent } from '@/domain/models'
import { displayName, roleOf } from '@/domain/services'
import { cn } from '@/lib/utils'

/** An agent's name with its role beside it (Sara · Frontend dev). `role`: another one to show, such as its role in a team. */
export function AgentName({ agent, role, className }: { agent: Pick<Agent, 'name' | 'display_name' | 'role'>; role?: string; className?: string }) {
  const shown = role?.trim() || roleOf(agent)
  return (
    <span className={cn('min-w-0 truncate', className)} title={shown ? `${displayName(agent)} · ${shown}` : undefined}>
      {displayName(agent)}
      {shown && <span className="font-normal text-muted"> · {shown}</span>}
    </span>
  )
}
