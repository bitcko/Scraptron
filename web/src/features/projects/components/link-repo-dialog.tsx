import { Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { Project, RepoCheck } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'
import { Button, Input, Switch } from '@/ui/atoms'
import { Combobox, Field } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'

const NAME = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}$/

/** The folder's last path part, as a repository name (spaces and odd characters become -). */
function nameFrom(folder: string) {
  const last = folder.trim().replace(/\/+$/, '').split('/').pop() ?? 'project'
  return last.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^[-.]+/, '') || 'project'
}

/**
 * Create a GitHub repository for a local-only project folder and push it, using the worker's own
 * GitHub sign-in (`gh repo create --source --push`).
 */
export function LinkRepoDialog({ project, check, onClose, onLinked }: { project: Project; check: RepoCheck; onClose: () => void; onLinked: () => void }) {
  const t = useTranslations()
  const { projects } = useRepositories()
  const owners = [check.info.gh_user, ...check.info.gh_orgs].filter(Boolean)
  type Values = { owner: string; name: string; private: boolean }
  const { register, control, handleSubmit, formState: { errors } } = useForm<Values>({
    mode: 'onTouched',
    defaultValues: { owner: owners[0] ?? '', name: nameFrom(project.repo_url), private: true },
  })
  const [owner, name, priv] = useWatch({ control, name: ['owner', 'name', 'private'] })
  const link = useAction(
    async (v: Values) => unwrap(await projects.linkRepo(project.id, { worker_id: check.worker_id, owner: v.owner, name: v.name.trim(), private: v.private })),
    (r) => t('Link.done', { repo: r.github }),
  )
  const submit = handleSubmit(async (v) => {
    if ((await link.execute(v)) !== undefined) {
      onLinked()
      onClose()
    }
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('Link.title')} description={t('Link.sub', { worker: check.worker_name })} closeLabel={t('Common.close')}>
      {!check.info.gh_ready ? (
        <>
          <p className="text-[13.5px]">{t('Link.signInFirst', { worker: check.worker_name })}</p>
          <code className="mt-2 block rounded-lg bg-surface-2 px-3 py-2 font-mono text-[13px]">gh auth login</code>
          <DialogFooter><Button onClick={onClose}>{t('Common.close')}</Button></DialogFooter>
        </>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1.4fr)] items-end gap-2">
            <Field label={t('Link.owner')}>
              <Controller control={control} name="owner" render={({ field }) => <Combobox {...field} options={owners.map((o) => ({ value: o, label: o }))} />} />
            </Field>
            <span className="pb-2 text-muted">/</span>
            <Field label={t('Link.name')} error={errors.name?.message}>
              <Input aria-invalid={!!errors.name} {...register('name', { validate: (v) => NAME.test(v.trim()) || t('Link.nameError') })} />
            </Field>
          </div>
          <label className="flex items-center gap-3 text-[13.5px]">
            <Controller control={control} name="private" render={({ field }) => <Switch checked={field.value} onChange={field.onChange} label={t('Link.private')} />} />
            {priv ? t('Link.privateOn') : t('Link.privateOff')}
          </label>
          <p className="rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] text-muted">{t('Link.summary', { repo: `${owner}/${name.trim()}`, branch: project.default_branch, folder: project.repo_url })}</p>
          <DialogFooter>
            <Button onClick={onClose}>{t('Common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={link.isRunning} disabled={!owner}>{t('Link.create')}</Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  )
}
