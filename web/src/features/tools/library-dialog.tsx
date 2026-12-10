import { useQuery } from '@tanstack/react-query'
import { BookOpen, Check, KeyRound, Plug, Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { matchesSearch } from '@/domain/services'
import { useAction } from '@/features/shared/use-action'
import { cn } from '@/lib/utils'
import { Badge, Button } from '@/ui/atoms'
import { SearchInput } from '@/ui/molecules'
import { Dialog } from '@/ui/organisms'
import { MCP_PRESETS, SKILL_PRESETS, type McpPreset } from './starter-library'

/**
 * The starter library: well-known skills and MCP servers. A skill is added at once; an MCP server opens its own
 * dialog filled in, so its keys are typed there and never kept in the app's code.
 */
export function LibraryDialog({ open, onOpenChange, onPickServer }: { open: boolean; onOpenChange: (open: boolean) => void; onPickServer: (preset: McpPreset) => void }) {
  const t = useTranslations('Library')
  const tc = useTranslations('Common')
  const { agents } = useRepositories()
  const [tab, setTab] = useState<'mcp' | 'skills'>('mcp')
  const [query, setQuery] = useState('')
  const servers = useQuery({ queryKey: ['mcp-servers'], queryFn: async () => unwrap(await agents.mcpServers()), enabled: open })
  const skills = useQuery({ queryKey: ['skills'], queryFn: async () => unwrap(await agents.skills()), enabled: open })
  const haveServer = new Set((servers.data ?? []).map((s) => s.name))
  const haveSkill = new Set((skills.data ?? []).map((s) => s.name))
  const add = useAction(async (name: string) => {
    const k = SKILL_PRESETS.find((x) => x.name === name)!
    return unwrap(await agents.saveSkill(null, { name: k.name, description: k.description, body: k.body }))
  }, (k) => t('skillAdded', { name: k.name }))
  const mcp = MCP_PRESETS.filter((m) => matchesSearch(query, m.name, t(`mcp.${m.id}`)))
  const found = SKILL_PRESETS.filter((k) => matchesSearch(query, k.name, k.description))
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('title')} description={t('sub')} closeLabel={tc('close')} wide>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label={t('title')} className="flex gap-1 rounded-lg bg-surface-2 p-1">
            {(['mcp', 'skills'] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={cn('flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1 text-[13px] font-medium', tab === k ? 'bg-surface text-fg shadow-sm' : 'text-muted hover:text-fg')}>
                {k === 'mcp' ? <Plug size={13} aria-hidden /> : <BookOpen size={13} aria-hidden />}
                {k === 'mcp' ? t('mcpTab', { n: MCP_PRESETS.length }) : t('skillsTab', { n: SKILL_PRESETS.length })}
              </button>
            ))}
          </div>
          <SearchInput className="min-w-48 flex-1" value={query} onChange={setQuery} label={t('search')} />
        </div>
        {tab === 'mcp' ? (
          <ul aria-label={t('mcpList')} className="divide-y divide-line rounded-xl border border-line">
            {mcp.map((m) => {
              const have = haveServer.has(m.name)
              return (
                <li key={m.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3.5 py-3 text-[13px]">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {m.name}
                      <Badge tone={m.transport === 'http' ? 'blue' : 'slate'}>{t(`transport.${m.transport}`)}</Badge>
                      {m.secrets?.length ? <Badge tone="amber"><KeyRound size={11} aria-hidden /> {t('needsKey')}</Badge> : null}
                    </p>
                    <p className="mt-0.5 text-muted">{t(`mcp.${m.id}`)}</p>
                  </div>
                  {have ? (
                    <span className="flex items-center gap-1 self-center text-[12.5px] text-ok"><Check size={13} aria-hidden /> {t('added')}</span>
                  ) : (
                    <Button size="sm" className="self-center" aria-label={t('addOne', { name: m.name })} onClick={() => onPickServer(m)}><Plus size={13} /> {t('add')}</Button>
                  )}
                </li>
              )
            })}
            {mcp.length === 0 && <li className="px-3.5 py-3 text-[13px] text-muted">{t('nothing', { query })}</li>}
          </ul>
        ) : (
          <ul aria-label={t('skillsList')} className="divide-y divide-line rounded-xl border border-line">
            {found.map((k) => {
              const have = haveSkill.has(k.name)
              return (
                <li key={k.name} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3.5 py-3 text-[13px]">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{k.name}</p>
                    <p className="mt-0.5 text-muted">{k.description}</p>
                  </div>
                  {have ? (
                    <span className="flex items-center gap-1 self-center text-[12.5px] text-ok"><Check size={13} aria-hidden /> {t('added')}</span>
                  ) : (
                    <Button size="sm" className="self-center" aria-label={t('addOne', { name: k.name })} loading={add.isRunning} onClick={() => add.execute(k.name)}><Plus size={13} /> {t('add')}</Button>
                  )}
                </li>
              )
            })}
            {found.length === 0 && <li className="px-3.5 py-3 text-[13px] text-muted">{t('nothing', { query })}</li>}
          </ul>
        )}
        <p className="text-[12px] text-muted">{tab === 'mcp' ? t('mcpHint') : t('skillsHint')}</p>
      </div>
    </Dialog>
  )
}
