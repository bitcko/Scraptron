// Dropdown options for things many screens pick from (agents; projects: `use-project-options.ts`).
import type { Agent } from '@/domain/models'
import { nameWithRole, roleOf } from '@/domain/services'
import type { ComboOption } from '@/ui/molecules'
import { AgentAvatar } from './status'

/** An agent as a dropdown option: avatar, name, and role (or handle); the handle is searchable too. */
export function agentOption(a: Agent, group?: string): ComboOption {
  return { value: a.id, label: nameWithRole(a), hint: !roleOf(a) && a.display_name ? a.name : undefined, keywords: a.name, icon: <AgentAvatar agent={a} size={20} />, group }
}
