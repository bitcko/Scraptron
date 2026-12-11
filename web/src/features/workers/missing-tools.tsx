import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { PROVIDERS, type Worker } from '@/domain/models'
import { installCommand, missingTools } from '@/domain/services'
import { CopyLine } from './copy-line'

/** What the owner still has to install on a worker, with the command for its system, so it can run agents. */
export function MissingTools({ worker }: { worker: Worker }) {
  const t = useTranslations('Workers')
  const missing = missingTools(worker)
  if (missing.length === 0) return null
  // No agent tool at all: the machine can't run agents yet.
  const agentTool = PROVIDERS.every((p) => missing.includes(p))
  return (
    <section aria-label={t('setup.label', { name: worker.name })} className="mt-3 flex flex-col gap-2 rounded-lg border border-line p-3">
      <p className="flex items-start gap-2 text-[13px] font-medium">
        <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" />
        {agentTool || missing.includes('git') ? t('setup.needed') : t('setup.optional')}
      </p>
      {missing.map((tool) => (
        <div key={tool} className="flex flex-col gap-1">
          <p className="text-[12px] text-muted">{t(tool === 'git' && worker.os === 'linux' ? 'setup.gitLinux' : `setup.${tool}`)}</p>
          <CopyLine text={installCommand(tool, worker.os)} label={t('setup.copy', { tool: t(`tool.${tool}`) })} />
        </div>
      ))}
      <p className="text-[12px] text-muted">{t('setup.after')}</p>
    </section>
  )
}
