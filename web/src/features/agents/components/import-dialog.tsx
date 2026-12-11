import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { PROVIDERS, TOOL_INFO, type AgentTool, type Provider } from '@/domain/models'
import { routes } from '@/lib/routes'
import { Button } from '@/ui/atoms'
import { Field, LoadingSkeleton, Select } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useImportAgents } from '../use-agents-view-model'

/** Where each tool keeps its agents, said under the picker. */
const IMPORT_HINT = { claude: 'importClaudeHint', codex: 'importCodexHint', gemini: null, antigravity: null } as const satisfies Record<Provider, string | null>

/** Import the agents you already use in Claude Code or Codex, from one of your own machines. */
export function ImportAgentsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('Agents')
  const tc = useTranslations('Common')
  const ts = useTranslations('Status')
  const vm = useImportAgents(open)
  const [chosen, setWorker] = useState('')
  const [tool, setTool] = useState<AgentTool>('claude')
  // The machine picked, or else the first one that is online.
  const picked = vm.machines.find((m) => m.id === chosen) ?? vm.machines.find((m) => m.online) ?? vm.machines[0]
  const worker = picked?.id ?? ''

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('importTitle')} description={t('importSub')} closeLabel={tc('close')}>
      {vm.loading ? (
        <LoadingSkeleton variant="lines" label={tc('loading')} />
      ) : vm.machines.length === 0 ? (
        <div className="flex flex-col gap-3 text-[13px]">
          <p>{t('importNoMachine')}</p>
          <Link to={routes.workers} className="inline-flex h-9 items-center self-start rounded-lg border border-line px-3.5 font-medium hover:bg-surface-2" onClick={() => onOpenChange(false)}>{t('importOpenWorkers')}</Link>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault()
            if ((await vm.run.execute(worker, tool)) !== undefined) onOpenChange(false)
          }}
        >
          <Field label={t('importMachine')} hint={picked && !picked.online ? t('importOffline', { name: picked.name }) : undefined}>
            <Select value={worker} onChange={(e) => setWorker(e.target.value)}>
              {vm.machines.map((m) => <option key={m.id} value={m.id}>{m.online ? m.name : t('importMachineOffline', { name: m.name })}</option>)}
            </Select>
          </Field>
          <Field label={t('importTool')} hint={IMPORT_HINT[tool] ? t(IMPORT_HINT[tool]) : undefined}>
            <Select value={tool} onChange={(e) => setTool(e.target.value as AgentTool)}>
              {PROVIDERS.filter((p) => TOOL_INFO[p].importSource).map((p) => <option key={p} value={p}>{ts(p)}</option>)}
            </Select>
          </Field>
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>{tc('cancel')}</Button>
            <Button type="submit" variant="primary" loading={vm.run.isRunning} disabled={!picked?.online}>{t('importButton')}</Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  )
}
