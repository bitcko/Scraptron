import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { McpServerInput, McpUses, SkillInput } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'
import { SKILL_PRESETS } from './starter-library'

/** Your MCP servers, read only while `enabled` (the library reads them only when it is open). */
function useMcpServerList(enabled = true) {
  const { agents } = useRepositories()
  return useQuery({ queryKey: ['mcp-servers'], queryFn: async () => unwrap(await agents.mcpServers()), enabled })
}

/** Your skills, read only while `enabled` (the library reads them only when it is open). */
function useSkillList(enabled = true) {
  const { agents } = useRepositories()
  return useQuery({ queryKey: ['skills'], queryFn: async () => unwrap(await agents.skills()), enabled })
}

/** The tools screen: your MCP servers and deleting one. */
export function useMcpServers() {
  const { agents } = useRepositories()
  const t = useTranslations('Tools')
  const q = useMcpServerList()
  return {
    servers: q.data ?? [],
    remove: useAction(async (id: string) => unwrap(await agents.deleteMcpServer(id)), () => t('deleted')),
  } as const
}

/** Saving an MCP server (new when `id` is null), then who it goes to. */
export function useSaveMcpServer() {
  const { agents } = useRepositories()
  const t = useTranslations('Tools')
  return useAction(async (id: string | null, input: McpServerInput, uses: McpUses) => {
    const saved = unwrap(await agents.saveMcpServer(id, input))
    return unwrap(await agents.setMcpUses(saved.id, uses))
  }, () => t('saved'))
}

/** The skills card: your skills, deleting one, and bringing one in from a SKILL.md file's text. */
export function useSkills() {
  const { agents } = useRepositories()
  const t = useTranslations('Skills')
  const q = useSkillList()
  return {
    skills: q.data ?? [],
    remove: useAction(async (id: string) => unwrap(await agents.deleteSkill(id)), () => t('deleted')),
    bring: useAction(async (text: string) => unwrap(await agents.saveSkill(null, { skill_md: text })), (k) => t('broughtIn', { name: k.name })),
  } as const
}

/** Saving a skill (new when `id` is null), then who it goes to. */
export function useSaveSkill() {
  const { agents } = useRepositories()
  const t = useTranslations('Skills')
  return useAction(async (id: string | null, input: SkillInput, uses: McpUses) => {
    const saved = unwrap(await agents.saveSkill(id, input))
    return unwrap(await agents.setSkillUses(saved.id, uses))
  }, () => t('saved'))
}

/** The starter library: which servers and skills you have already (by name), and adding a starter skill. */
export function useLibrary(open: boolean) {
  const { agents } = useRepositories()
  const t = useTranslations('Library')
  const servers = useMcpServerList(open)
  const skills = useSkillList(open)
  return {
    haveServer: new Set((servers.data ?? []).map((s) => s.name)),
    haveSkill: new Set((skills.data ?? []).map((s) => s.name)),
    add: useAction(async (name: string) => {
      const k = SKILL_PRESETS.find((x) => x.name === name)!
      return unwrap(await agents.saveSkill(null, { name: k.name, description: k.description, body: k.body }))
    }, (k) => t('skillAdded', { name: k.name })),
  } as const
}
