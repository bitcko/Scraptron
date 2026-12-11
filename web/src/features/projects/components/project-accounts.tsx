import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { ACCOUNT_PROVIDERS, type Project } from '@/domain/models'
import { routes } from '@/lib/routes'
import { Button } from '@/ui/atoms'
import { Combobox, Field } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useProjectAccounts } from '@/features/workers/use-accounts'

/** Which login a project's agents use for each tool: the tool's usual one on any worker, or one of your other
 *  accounts (then they run only on that account's machine). */
export function ProjectAccountsDialog({ project, open, onOpenChange }: { project: Pick<Project, 'id'>; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('Accounts')
  const tw = useTranslations('Workers')
  const tc = useTranslations('Common')
  const vm = useProjectAccounts(project.id)
  // A tool is offered when you have an account for it, or the project still uses one.
  const tools = ACCOUNT_PROVIDERS.filter((p) => vm.mine.some((a) => a.tool === p) || vm.chosen?.[p])
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('projectTitle')} description={t('projectBody')} closeLabel={tc('close')}>
      <div className="flex flex-col gap-4">
        {!vm.loading && tools.length === 0 && (
          <p className="text-[13px] text-muted">
            {t('projectNone')} <Link to={routes.workers} className="font-medium text-accent hover:underline">{t('projectNoneLink')}</Link>
          </p>
        )}
        {tools.map((tool) => {
          const chosen = vm.chosen?.[tool] ?? null
          const options = vm.mine.filter((a) => a.tool === tool && (a.status === 'ready' || a.id === chosen?.id))
          return (
            <Field key={tool} label={t('projectTool', { tool: tw(`tool.${tool}`) })} hint={t('projectToolHint')}>
              <Combobox
                aria-label={t('projectTool', { tool: tw(`tool.${tool}`) })}
                value={chosen?.id ?? ''}
                onChange={(v) => vm.set.execute(tool, v || null)}
                options={[
                  { value: '', label: t('default') },
                  ...options.map((a) => ({ value: a.id, label: `${a.label} · ${a.worker_name}`, hint: a.status === 'ready' ? a.email || undefined : t(`status.${a.status}`) })),
                ]}
              />
            </Field>
          )
        })}
      </div>
      <DialogFooter>
        <Button variant="primary" onClick={() => onOpenChange(false)}>{t('done')}</Button>
      </DialogFooter>
    </Dialog>
  )
}
