import { useTranslations } from 'use-intl'
import type { McpUses } from '@/domain/models'
import { useCatalog } from '@/features/shared/use-action'
import { nameWithRole } from '@/domain/services'

/** Where a tool is used: agents, teams and projects you can see. It goes with your own chats there. */
export function UsesPicker({ value, onChange }: { value: McpUses; onChange: (v: McpUses) => void }) {
  const t = useTranslations('Tools')
  const catalog = useCatalog()
  const pick = (key: keyof McpUses, id: string, on: boolean) => onChange({ ...value, [key]: on ? [...value[key], id] : value[key].filter((x) => x !== id) })
  const group = (key: keyof McpUses, label: string, items: { id: string; name: string }[]) =>
    items.length > 0 && (
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-[12.5px] font-medium text-muted">{label}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {items.map((x) => (
            <label key={x.id} className="flex items-center gap-1.5 text-[13px]">
              <input type="checkbox" className="h-3.5 w-3.5" checked={value[key].includes(x.id)} onChange={(e) => pick(key, x.id, e.target.checked)} /> {x.name}
            </label>
          ))}
        </div>
      </fieldset>
    )
  return (
    <section aria-label={t('usesTitle')} className="flex flex-col gap-2 rounded-lg border border-line p-3">
      <p className="text-[13px] font-medium">{t('usesTitle')}</p>
      <p className="text-[12px] text-muted">{t('usesHint')}</p>
      {group('agent_ids', t('agents'), catalog.agents.map((a) => ({ id: a.id, name: nameWithRole(a) })))}
      {group('team_ids', t('teams'), catalog.teams.map((x) => ({ id: x.id, name: x.name })))}
      {group('project_ids', t('projects'), catalog.projects.map((x) => ({ id: x.id, name: x.name })))}
    </section>
  )
}
