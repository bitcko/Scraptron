import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useQuery } from '@tanstack/react-query'
import { Brain, Pencil, Plus, Trash2, Users } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { Note, NoteFilter } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'
import { cn } from '@/lib/utils'
import { Button, Textarea } from '@/ui/atoms'
import { LoadingSkeleton, LoadMore, Select } from '@/ui/molecules'
import { usePaged } from '@/features/shared/use-paged'
import { timeAgo } from '@/ui/format'
import { useConfirm } from '@/ui/organisms/confirm'

export type NoteTarget = { key: string; label: string; filter: NoteFilter }

/**
 * What agents remember between chats: the notes that go into every new chat, newest first.
 * People can add, fix and remove them; agents do the same with their remember / forget tools.
 */
export function MemoryPanel({ filter, targets, names = {}, canEdit = true, empty }: {
  /** Which notes to show. */
  filter: NoteFilter
  /** Where a new note can go (the first is the default). None: no adding. */
  targets: NoteTarget[]
  /** Agent names by id, to label each agent's notes. */
  names?: Record<string, string>
  canEdit?: boolean
  empty: string
}) {
  const t = useTranslations('Memory')
  const tc = useTranslations('Common')
  const { memory } = useRepositories()
  const confirm = useConfirm()
  const q = useQuery({ queryKey: ['memory', filter], queryFn: async () => unwrap(await memory.list(filter)) })
  const page = usePaged(q.data ?? [], JSON.stringify(filter), 10)
  const form = useForm<{ text: string; target: string }>({ defaultValues: { text: '', target: '0' } })
  const text = useWatch({ control: form.control, name: 'text' })
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const add = useAction(async (v: { text: string; target: string }) => unwrap(await memory.add({ ...targets[Number(v.target)]!.filter, text: v.text.trim() })))
  const save = useAction(async (id: string, v: string) => unwrap(await memory.edit(id, v)))
  const remove = useAction(async (id: string) => unwrap(await memory.remove(id)))

  const label = (n: Note) => (n.scope === 'project' ? t('team') : n.scope === 'agent' ? names[n.agent_id ?? ''] ?? t('agent') : null)
  const del = async (n: Note) => {
    if (await confirm({ title: t('deleteTitle'), body: n.text, confirm: tc('delete'), cancel: tc('cancel'), danger: true })) await remove.execute(n.id)
  }

  return (
    <div className="flex flex-col">
      {q.isPending ? (
        <LoadingSkeleton variant="lines" className="p-4" label={tc('loading')} />
      ) : !q.data?.length ? (
        <p className="flex items-start gap-2 px-4 py-3 text-[13px] text-muted"><Brain size={15} className="mt-0.5 shrink-0" /> {empty}</p>
      ) : (
        <ul className="divide-y divide-line" aria-label={t('list')}>
          {page.items.map((n) => (
            <li key={n.id} className="group px-4 py-2.5">
              {editing?.id === n.id ? (
                <form
                  className="flex flex-col gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if ((await save.execute(n.id, editing.text)) !== undefined) setEditing(null)
                  }}
                >
                  <Textarea aria-label={t('editLabel')} rows={2} value={editing.text} onChange={(e) => setEditing({ id: n.id, text: e.target.value })} autoFocus />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" onClick={() => setEditing(null)}>{tc('cancel')}</Button>
                    <Button size="sm" type="submit" variant="primary" disabled={!editing.text.trim() || save.isRunning}>{tc('save')}</Button>
                  </div>
                </form>
              ) : (
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] whitespace-pre-wrap">
                      {label(n) && (
                        <span className={cn('mr-1.5 inline-flex items-center gap-1 rounded px-1.5 align-[1px] text-[11px] font-medium', n.scope === 'project' ? 'bg-teal-500/12 text-teal-700 dark:text-teal-300' : 'bg-accent-soft text-accent')}>
                          {n.scope === 'project' && <Users size={11} />} {label(n)}
                        </span>
                      )}
                      {n.text}
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-muted">{t('by', { who: n.author || t('someone'), when: timeAgo(n.updated_at) })}</p>
                  </div>
                  {canEdit && (
                    <span className="flex shrink-0 gap-0.5">
                      <button type="button" aria-label={t('edit')} title={t('edit')} onClick={() => setEditing({ id: n.id, text: n.text })} className="cursor-pointer rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"><Pencil size={13} /></button>
                      <button type="button" aria-label={t('delete')} title={t('delete')} onClick={() => del(n)} className="cursor-pointer rounded p-1 text-muted hover:bg-danger/10 hover:text-danger"><Trash2 size={13} /></button>
                    </span>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <LoadMore className="border-t border-line" shown={page.shown} total={page.total} more={page.more} onMore={page.showMore} />
      {canEdit && targets.length > 0 && (
        <form
          className="flex flex-col gap-2 border-t border-line p-3"
          onSubmit={form.handleSubmit(async (v) => {
            if ((await add.execute(v)) !== undefined) form.reset({ text: '', target: v.target })
          })}
        >
          <Textarea aria-label={t('newLabel')} rows={2} placeholder={t('placeholder')} {...form.register('text', { validate: (v) => !!v.trim() })} />
          <div className="flex items-center gap-2">
            {targets.length > 1 && (
              <Select aria-label={t('for')} className="h-8 min-w-0 flex-1 text-[13px]" {...form.register('target')}>
                {targets.map((x, i) => <option key={x.key} value={i}>{x.label}</option>)}
              </Select>
            )}
            <Button size="sm" type="submit" variant="primary" className="ml-auto" disabled={!text.trim()} loading={add.isRunning}><Plus size={13} /> {t('add')}</Button>
          </div>
        </form>
      )}
    </div>
  )
}
