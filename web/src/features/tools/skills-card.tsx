import { useQuery } from '@tanstack/react-query'
import { BookOpen, FileUp, Pencil, Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { McpUses, Skill } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'
import { Badge, Button, Input, Textarea } from '@/ui/atoms'
import { Card, CardHeader, Empty, Field } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import { UsesPicker } from './uses-picker'

/**
 * Your skills: instructions for one kind of work (release steps, a review checklist, a brand's voice), in the
 * Agent Skills format that Claude Code, Codex and Gemini CLI all read. Write one here or bring in a SKILL.md.
 */
export function SkillsCard() {
  const t = useTranslations('Skills')
  const tc = useTranslations('Common')
  const { agents } = useRepositories()
  const q = useQuery({ queryKey: ['skills'], queryFn: async () => unwrap(await agents.skills()) })
  const [editing, setEditing] = useState<Skill | 'new' | null>(null)
  const confirm = useConfirm()
  const remove = useAction(async (id: string) => unwrap(await agents.deleteSkill(id)), () => t('deleted'))
  const file = useRef<HTMLInputElement>(null)
  const bring = useAction(async (text: string) => unwrap(await agents.saveSkill(null, { skill_md: text })), (k) => t('broughtIn', { name: k.name }))
  const skills = q.data ?? []
  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2"><BookOpen size={16} aria-hidden /> {t('title')}</span>}
        sub={t('sub')}
        action={
          <span className="flex gap-2">
            <input ref={file} type="file" accept=".md,text/markdown" aria-label={t('bringIn')} className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) await bring.execute(await f.text()); e.target.value = '' }} />
            <Button size="sm" onClick={() => file.current?.click()}><FileUp size={14} /> {t('bringIn')}</Button>
            <Button size="sm" variant="primary" onClick={() => setEditing('new')}><Plus size={14} /> {t('write')}</Button>
          </span>
        }
      />
      {skills.length === 0 ? (
        <Empty title={t('none')}>{t('noneHint')}</Empty>
      ) : (
        <ul aria-label={t('title')} className="divide-y divide-line">
          {skills.map((k) => {
            const uses = k.agent_ids.length + k.team_ids.length + k.project_ids.length
            return (
              <li key={k.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-[13px]">
                <span className="font-medium">{k.name}</span>
                <Badge>{t('version', { n: k.version })}</Badge>
                <span className="min-w-0 flex-1 truncate text-muted">{k.description}</span>
                <span className="text-muted">{uses === 0 ? t('unused') : t('usedBy', { n: uses })}</span>
                <Button size="sm" variant="ghost" aria-label={t('editOne', { name: k.name })} onClick={() => setEditing(k)}><Pencil size={13} /></Button>
                <Button size="sm" variant="ghost" className="text-danger" aria-label={t('deleteOne', { name: k.name })}
                  onClick={async () => { if (await confirm({ title: t('deleteTitle', { name: k.name }), body: t('deleteBody'), confirm: tc('delete'), cancel: tc('cancel'), danger: true })) await remove.execute(k.id) }}>
                  <Trash2 size={13} />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <SkillDialog skill={editing} onClose={() => setEditing(null)} />
    </Card>
  )
}

function SkillDialog({ skill, onClose }: { skill: Skill | 'new' | null; onClose: () => void }) {
  const t = useTranslations('Skills')
  const tc = useTranslations('Common')
  const { agents } = useRepositories()
  const old = skill && skill !== 'new' ? skill : null
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [body, setBody] = useState('')
  const [uses, setUses] = useState<McpUses>({ agent_ids: [], team_ids: [], project_ids: [] })
  // Fill the fields each time the dialog opens on a skill (or on a new one).
  const [loaded, setLoaded] = useState<typeof skill>(null)
  if (loaded !== skill) {
    setLoaded(skill)
    if (skill) {
      setName(old?.name ?? '')
      setDescription(old?.description ?? '')
      setBody(old?.body ?? '')
      setUses({ agent_ids: old?.agent_ids ?? [], team_ids: old?.team_ids ?? [], project_ids: old?.project_ids ?? [] })
    }
  }
  const save = useAction(async () => {
    const saved = unwrap(await agents.saveSkill(old?.id ?? null, { name: name.trim(), description: description.trim(), body }))
    return unwrap(await agents.setSkillUses(saved.id, uses))
  }, () => t('saved'))
  const files = Object.keys(old?.files ?? {})
  return (
    <Dialog open={!!skill} onOpenChange={(o) => !o && onClose()} title={old ? t('editTitle', { name: old.name }) : t('newTitle')} closeLabel={tc('close')} wide>
      <form className="flex flex-col gap-3" noValidate onSubmit={async (e) => { e.preventDefault(); if ((await save.execute()) !== undefined) onClose() }}>
        <Field label={t('name')} hint={t('nameHint')}><Input value={name} placeholder="release-steps" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t('description')} hint={t('descriptionHint')}><Input value={description} placeholder={t('descriptionPlaceholder')} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label={t('body')} hint={t('bodyHint')}><Textarea rows={10} className="font-mono text-[12.5px]" value={body} onChange={(e) => setBody(e.target.value)} /></Field>
        {files.length > 0 && <p className="text-[12px] text-muted">{t('files', { files: files.join(', ') })}</p>}
        <UsesPicker value={uses} onChange={setUses} />
        <DialogFooter>
          <Button onClick={onClose}>{tc('cancel')}</Button>
          <Button type="submit" variant="primary" loading={save.isRunning}>{tc('save')}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
