import { ShieldCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslations } from 'use-intl'
import { APP_PERMISSIONS, PERMISSION_MODES, WORKER_PERMISSIONS, type AgentPermissions, type PermissionChange, type PermissionName } from '@/domain/models'
import { QueryState } from '@/features/shared/page'
import { PageGuide } from '@/features/shared/page-guide'
import { AgentAvatar } from '@/features/shared/status'
import { Switch } from '@/ui/atoms'
import { Card, Empty, NoResults, PageHeader, SearchInput, Select } from '@/ui/molecules'
import { usePermissionsViewModel } from './use-permissions-view-model'

const COLUMNS: readonly PermissionName[] = [...APP_PERMISSIONS, ...WORKER_PERMISSIONS, 'git']

const isOn = (a: AgentPermissions, what: PermissionName) =>
  what === 'git' ? a.git_access : ([...a.app_access, ...a.worker_access] as string[]).includes(what)

/** One permission of one agent: a switch, a team agent's permission mode, or nothing where it can't have it. */
function Permission({ agent, what, busy, onChange }: { agent: AgentPermissions; what: PermissionName; busy: boolean; onChange: (c: PermissionChange) => void }) {
  const t = useTranslations('Permissions')
  const modes = useTranslations('Modes')
  const name = agent.display_name || agent.name
  if (what === 'company' && agent.kind !== 'manager') return <span className="text-[12px] text-muted" title={t('ceoOnly')}><span aria-hidden>–</span><span className="sr-only">{t('ceoOnly')}</span></span>
  if (what === 'commands' && agent.kind === 'agent') {
    return (
      <Select aria-label={t('modeOf', { name })} className="w-36" value={agent.permission_mode} disabled={busy} onChange={(e) => onChange({ mode: e.target.value as AgentPermissions['permission_mode'] })}>
        {PERMISSION_MODES.map((m) => <option key={m} value={m}>{modes(m)}</option>)}
      </Select>
    )
  }
  return <Switch label={t('of', { what: t(`names.${what}`), name })} checked={isOn(agent, what)} disabled={busy} onChange={(on) => onChange(on ? { on: [what] } : { off: [what] })} />
}

/** A cell that names itself on narrow screens, where the column heads are gone. */
function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <td className="px-3 py-2 max-lg:flex max-lg:min-h-11 max-lg:items-center max-lg:justify-between max-lg:gap-3 max-lg:px-4 max-lg:py-1.5">
      <span aria-hidden className="text-[13px] lg:hidden">{label}</span>
      {children}
    </td>
  )
}

export function PermissionsScreen() {
  const t = useTranslations('Permissions')
  const vm = usePermissionsViewModel()
  return (
    <>
      <PageHeader guide={<PageGuide page="permissions" />} title={t('title')} sub={t('sub')} />
      <QueryState skeleton="list" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
        {vm.all.length === 0 ? (
          <Card><Empty icon={<ShieldCheck size={28} />} title={t('none')}>{t('noneBody')}</Empty></Card>
        ) : (
          <>
            <SearchInput className="mb-4 w-full max-w-sm" label={t('search')} placeholder={t('searchPlaceholder')} value={vm.search} onChange={vm.setSearch} />
            {vm.shown.length === 0 ? <NoResults query={vm.search} onClear={() => vm.setSearch('')} /> : (
              <Card className="overflow-x-auto">
                <table className="w-full text-left max-lg:block">
                  <thead className="text-[12px] text-muted max-lg:sr-only">
                    <tr>
                      <th scope="col" rowSpan={2} className="px-4 py-2 align-bottom font-medium">{t('agent')}</th>
                      <th scope="colgroup" colSpan={APP_PERMISSIONS.length} className="px-3 pt-3 font-semibold text-fg">{t('app')}</th>
                      <th scope="colgroup" colSpan={WORKER_PERMISSIONS.length + 1} className="px-3 pt-3 font-semibold text-fg">{t('worker')}</th>
                    </tr>
                    <tr>{COLUMNS.map((c) => <th key={c} scope="col" title={t(`hints.${c}`)} className="px-3 py-2 font-medium">{t(`names.${c}`)}</th>)}</tr>
                  </thead>
                  <tbody className="max-lg:block">
                    {vm.shown.map((a) => (
                      <tr key={a.id} className="border-t border-line max-lg:block max-lg:py-2">
                        <th scope="row" className="px-4 py-2.5 font-normal max-lg:block">
                          <span className="flex items-center gap-2.5">
                            <AgentAvatar agent={a} size={30} />
                            <span className="min-w-0">
                              <span className="block truncate text-[13.5px] font-medium">{a.display_name || a.name}</span>
                              <span className="block truncate text-[12px] text-muted">{a.role}</span>
                            </span>
                          </span>
                        </th>
                        {COLUMNS.map((c) => (
                          <Cell key={c} label={t(`names.${c}`)}>
                            <Permission agent={a} what={c} busy={vm.change.status === 'running'} onChange={(x) => void vm.change.execute(a, x)} />
                          </Cell>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}
            <dl className="mt-5 grid gap-x-6 gap-y-2 text-[12.5px] sm:grid-cols-2">
              {COLUMNS.map((c) => (
                <div key={c}><dt className="inline font-medium">{t(`names.${c}`)}: </dt><dd className="inline text-muted">{t(`hints.${c}`)}</dd></div>
              ))}
            </dl>
            <p className="mt-4 text-[12.5px] text-muted">{t('limits')}</p>
          </>
        )}
      </QueryState>
    </>
  )
}
