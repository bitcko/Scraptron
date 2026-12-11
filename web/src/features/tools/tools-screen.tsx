import { useQuery } from '@tanstack/react-query'
import { Library, Pencil, Plug, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { MCP_TRANSPORTS, type McpServer } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'
import { Badge, Button, Input, PasswordInput, Textarea } from '@/ui/atoms'
import { Card, CardHeader, Empty, Field, PageHeader, Select } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import { LibraryDialog } from './library-dialog'
import { SkillsCard } from './skills-card'
import type { McpPreset } from './starter-library'
import { UsesPicker } from './uses-picker'
import { PageGuide } from '@/features/shared/page-guide'

/**
 * Your tools for agents: MCP servers (and skills), kept once and given to agents, teams or projects. They go
 * with your own chats there, whatever tool the agent runs on.
 */
export function ToolsScreen() {
  const t = useTranslations('Tools')
  const { agents } = useRepositories()
  const q = useQuery({ queryKey: ['mcp-servers'], queryFn: async () => unwrap(await agents.mcpServers()) })
  const [editing, setEditing] = useState<Editing>(null)
  const [library, setLibrary] = useState(false)
  const confirm = useConfirm()
  const tc = useTranslations('Common')
  const remove = useAction(async (id: string) => unwrap(await agents.deleteMcpServer(id)), () => t('deleted'))
  const servers = q.data ?? []
  return (
    <>
      <PageHeader guide={<PageGuide page="tools" />} title={t('title')} sub={t('sub')} actions={<><Button onClick={() => setLibrary(true)}><Library size={16} /> {t('library')}</Button><Button variant="primary" onClick={() => setEditing('new')}><Plus size={16} /> {t('add')}</Button></>} />
      <Card className="mb-4">
        <CardHeader title={<span className="flex items-center gap-2"><Plug size={16} aria-hidden /> {t('mcpTitle')}</span>} sub={t('mcpSub')} />
        {servers.length === 0 ? (
          <Empty title={t('none')}>{t('noneHint')}</Empty>
        ) : (
          <ul aria-label={t('mcpTitle')} className="divide-y divide-line">
            {servers.map((m) => {
              const uses = m.agent_ids.length + m.team_ids.length + m.project_ids.length
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-[13px]">
                  <span className="font-medium">{m.name}</span>
                  <Badge tone={m.transport === 'http' ? 'blue' : 'slate'}>{t(`transport.${m.transport}`)}</Badge>
                  <code className="min-w-0 truncate text-[12px] text-muted">{m.transport === 'http' ? m.url : [m.command, ...m.args].join(' ')}</code>
                  {m.secret_names.map((k) => <Badge key={k} tone="amber">{k}</Badge>)}
                  <span className="ml-auto text-muted">{uses === 0 ? t('unused') : t('usedBy', { n: uses })}</span>
                  <Button size="sm" variant="ghost" aria-label={t('editOne', { name: m.name })} onClick={() => setEditing(m)}><Pencil size={13} /></Button>
                  <Button size="sm" variant="ghost" className="text-danger" aria-label={t('deleteOne', { name: m.name })}
                    onClick={async () => { if (await confirm({ title: t('deleteTitle', { name: m.name }), body: t('deleteBody'), confirm: tc('delete'), cancel: tc('cancel'), danger: true })) await remove.execute(m.id) }}>
                    <Trash2 size={13} />
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
      <SkillsCard />
      <LibraryDialog open={library} onOpenChange={setLibrary} onPickServer={(preset) => { setLibrary(false); setEditing({ preset }) }} />
      <McpServerDialog server={editing} onClose={() => setEditing(null)} />
    </>
  )
}

type Secret = { name: string; value: string; kept: boolean }
/** What the server dialog is open on: a server of yours, a new one, or one from the starter library. */
type Editing = McpServer | 'new' | { preset: McpPreset } | null

function McpServerDialog({ server, onClose }: { server: Editing; onClose: () => void }) {
  const t = useTranslations('Tools')
  const tc = useTranslations('Common')
  const { agents } = useRepositories()
  const old = server && server !== 'new' && !('preset' in server) ? server : null
  const preset = server && server !== 'new' && 'preset' in server ? server.preset : null
  const [name, setName] = useState('')
  const [transport, setTransport] = useState<McpServer['transport']>('stdio')
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  const [url, setUrl] = useState('')
  const [notes, setNotes] = useState('')
  const [secrets, setSecrets] = useState<Secret[]>([])
  const [uses, setUses] = useState({ agent_ids: [] as string[], team_ids: [] as string[], project_ids: [] as string[] })
  // Fill the fields each time the dialog opens on a server (or on a new one).
  const [loaded, setLoaded] = useState<typeof server>(null)
  if (loaded !== server) {
    setLoaded(server)
    if (server) {
      setName(old?.name ?? preset?.name ?? '')
      setTransport(old?.transport ?? preset?.transport ?? 'stdio')
      setCommand(old?.command ?? preset?.command ?? '')
      setArgs((old?.args ?? preset?.args ?? []).join('\n'))
      setUrl(old?.url ?? preset?.url ?? '')
      setNotes(old?.notes ?? preset?.notes ?? '')
      setSecrets(old ? old.secret_names.map((n) => ({ name: n, value: '', kept: true })) : (preset?.secrets ?? []).map((n) => ({ name: n, value: '', kept: false })))
      setUses({ agent_ids: old?.agent_ids ?? [], team_ids: old?.team_ids ?? [], project_ids: old?.project_ids ?? [] })
    }
  }
  const save = useAction(async () => {
    const changes: Record<string, string | null> = {}
    for (const n of old?.secret_names ?? []) if (!secrets.some((s) => s.name === n)) changes[n] = null
    for (const s of secrets) if (s.name.trim() && (!s.kept || s.value)) changes[s.name.trim()] = s.value
    const saved = unwrap(await agents.saveMcpServer(old?.id ?? null, { name: name.trim(), transport, command: command.trim(), args: args.split('\n').map((a) => a.trim()).filter(Boolean), url: url.trim(), notes, secrets: changes }))
    return unwrap(await agents.setMcpUses(saved.id, uses))
  }, () => t('saved'))
  return (
    <Dialog open={!!server} onOpenChange={(o) => !o && onClose()} title={old ? t('editTitle', { name: old.name }) : t('newTitle')} closeLabel={tc('close')} wide>
      <form className="flex flex-col gap-3" noValidate onSubmit={async (e) => { e.preventDefault(); if ((await save.execute()) !== undefined) onClose() }}>
        <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
          <Field label={t('name')} hint={t('nameHint')}><Input value={name} placeholder="github" onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={t('kind')}>
            <Select value={transport} onChange={(e) => setTransport(e.target.value as McpServer['transport'])}>
              {MCP_TRANSPORTS.map((x) => <option key={x} value={x}>{t(`transport.${x}`)}</option>)}
            </Select>
          </Field>
        </div>
        {transport === 'stdio' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('command')} hint={t('commandHint')}><Input value={command} placeholder="npx" onChange={(e) => setCommand(e.target.value)} /></Field>
            <Field label={t('args')} hint={t('argsHint')}><Textarea rows={3} className="font-mono text-[12.5px]" value={args} placeholder={'-y\n@modelcontextprotocol/server-github'} onChange={(e) => setArgs(e.target.value)} /></Field>
          </div>
        ) : (
          <Field label={t('url')}><Input value={url} placeholder="https://mcp.example.com/mcp" onChange={(e) => setUrl(e.target.value)} /></Field>
        )}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[13px] font-medium">{transport === 'http' ? t('headers') : t('env')}</legend>
          <p className="text-[12px] text-muted">{t('secretsHint')}</p>
          {secrets.map((s, i) => (
            <div key={i} className="flex gap-2">
              <Input aria-label={t('secretName')} className="w-48 font-mono text-[12.5px]" value={s.name} disabled={s.kept} onChange={(e) => setSecrets((all) => all.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <PasswordInput aria-label={t('secretValue', { name: s.name || '…' })} className="flex-1" placeholder={s.kept ? t('kept') : ''} value={s.value} onChange={(e) => setSecrets((all) => all.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
              <Button size="icon" variant="ghost" aria-label={t('removeSecret', { name: s.name || '…' })} onClick={() => setSecrets((all) => all.filter((_, j) => j !== i))}><X size={14} /></Button>
            </div>
          ))}
          <Button size="sm" className="self-start" onClick={() => setSecrets((all) => [...all, { name: '', value: '', kept: false }])}><Plus size={13} /> {t('addSecret')}</Button>
        </fieldset>
        <Field label={t('notes')}><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <UsesPicker value={uses} onChange={setUses} />
        <DialogFooter>
          <Button onClick={onClose}>{tc('cancel')}</Button>
          <Button type="submit" variant="primary" loading={save.isRunning}>{tc('save')}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
