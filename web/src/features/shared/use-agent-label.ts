import { nameWithRole } from '@/domain/services'
import { useCatalog } from './use-action'

/**
 * An agent's name and role by its id, for rows that carry only the agent's id and name (a task, a chat).
 * One that isn't in your list (a teammate's, or a deleted one) keeps the name the row came with.
 */
export function useAgentLabel() {
  const { agents } = useCatalog()
  return (id: string | null | undefined, name: string | null | undefined): string | null => {
    const a = id ? agents.find((x) => x.id === id) : undefined
    return a ? nameWithRole(a) : name || null
  }
}
