// Dropdown options for things many screens pick from (agents, projects).
import type { Agent, Project } from '@/domain/models'
import type { ComboOption } from '@/ui/molecules'
import { AgentAvatar } from './status'

/** An agent as a dropdown option: avatar, name, and its role (or handle); the handle is searchable too. */
export function agentOption(a: Agent, group?: string): ComboOption {
  return { value: a.id, label: a.display_name || a.name, hint: a.role || (a.display_name ? a.name : undefined), keywords: a.name, icon: <AgentAvatar agent={a} size={20} />, group }
}

/** Projects as dropdown options, with a "none / all" choice first when `first` is given. */
export function projectOptions(projects: readonly Pick<Project, 'id' | 'name'>[], first?: string): ComboOption[] {
  return [...(first ? [{ value: '', label: first }] : []), ...projects.map((p) => ({ value: p.id, label: p.name }))]
}
