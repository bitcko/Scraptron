import { useQuery } from '@tanstack/react-query'
import { Check, Circle, Download } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { ImportAgentsDialog } from '@/features/agents/components/import-dialog'
import { routes } from '@/lib/routes'
import { Button } from '@/ui/atoms'
import { Card } from '@/ui/molecules'

/** For a new account: what is left before the first agent works. Each step ticks itself; all done, it is gone. */
export function FirstSteps() {
  const t = useTranslations('Dashboard')
  const { dashboard } = useRepositories()
  const [importing, setImporting] = useState(false)
  const { data } = useQuery({ queryKey: ['dashboard'], queryFn: async () => unwrap(await dashboard.get()) })
  const s = data?.setup
  if (!s || Object.values(s).every(Boolean)) return null
  return (
    <Card className="mx-3 mt-6 p-4">
      <h2 className="text-[15px] font-semibold">{t('welcomeTitle')}</h2>
      <p className="mt-0.5 text-[13px] text-muted">{t('welcomeBody')}</p>
      <ol className="mt-3 grid gap-2 sm:grid-cols-2" aria-label={t('welcomeTitle')}>
        <Step done={!!s.worker} label={t('stepWorker')} hint={t('stepWorkerHint')} to={routes.workers} />
        <Step done={!!s.agent_tool} label={t('stepTool')} hint={t('stepToolHint')} to={routes.workers} />
        <Step done={!!s.agents} label={t('stepAgents')} hint={t('stepAgentsHint')}>
          <span className="flex flex-wrap gap-1.5">
            <Button size="sm" onClick={() => setImporting(true)}><Download size={14} className="shrink-0" /> {t('stepImport')}</Button>
            <Link to={routes.agents} className="inline-flex min-h-8 items-center rounded-lg px-2 text-[12.5px] font-medium hover:bg-surface-2">{t('stepCreate')}</Link>
          </span>
        </Step>
        <Step done={!!s.projects} label={t('stepProject')} hint={t('stepProjectHint')} to={routes.projects} />
        <Step done={!!s.chats} label={t('stepChat')} hint={t('stepChatHint')} />
      </ol>
      <ImportAgentsDialog open={importing} onOpenChange={setImporting} />
    </Card>
  )
}

function Step({ done, label, hint, to, children }: { done: boolean; label: string; hint: string; to?: string; children?: ReactNode }) {
  return (
    <li className="flex min-w-0 items-start gap-2.5 rounded-lg border border-line p-3 text-[13px]" aria-label={`${label}${done ? ' (done)' : ''}`}>
      {done ? <Check size={17} className="mt-0.5 shrink-0 text-ok" aria-hidden /> : <Circle size={17} className="mt-0.5 shrink-0 text-muted" aria-hidden />}
      <span className="flex min-w-0 flex-col gap-1">
        {to && !done ? <Link to={to} className="font-medium hover:text-accent hover:underline">{label}</Link> : <span className={done ? 'text-muted line-through' : 'font-medium'}>{label}</span>}
        {!done && <span className="text-[12px] text-muted">{hint}</span>}
        {!done && children}
      </span>
    </li>
  )
}
