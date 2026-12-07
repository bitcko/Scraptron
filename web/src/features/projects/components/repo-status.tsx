import { AlertTriangle, CheckCircle2, GitBranch, GitPullRequest, XCircle } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { RepoCheck } from '@/domain/models'
import { Spinner } from '@/ui/atoms'
import { errorMessage } from '@/ui/error-message'

/** What the worker found: found and linked, found but local only, or not found (with why). */
/** `onLink`: offer "Link to GitHub" for a local-only folder (project managers). */
export function RepoStatus({ loading, check, error, branch, compact = false, onLink }: { loading: boolean; check?: RepoCheck; error?: unknown; branch: string; compact?: boolean; onLink?: () => void }) {
  const t = useTranslations('Repo')
  const tAll = useTranslations()
  const line = 'flex items-start gap-2 text-[12.5px]'
  if (loading) return <p className={`${line} text-muted`}><Spinner label={t('checking')} className="mt-0.5 h-3.5 w-3.5" /> {t('checking')}</p>
  if (error) return <p role="alert" className={`${line} text-warn`}><AlertTriangle size={15} className="mt-0.5 shrink-0" /> {errorMessage(error, tAll)}</p>
  if (!check) return null
  const { info, worker_name: w } = check
  if (!info.ok)
    return (
      <p role="alert" className={`${line} text-danger`}>
        <XCircle size={15} className="mt-0.5 shrink-0" />
        <span>{t('notFound', { worker: w })} {info.error}</span>
      </p>
    )
  return (
    <div className="flex flex-col gap-1">
      <p className={`${line} text-ok`}>
        <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
        <span className="text-fg">{info.local ? t('foundLocal', { worker: w }) : t('foundRemote', { worker: w })}</span>
      </p>
      {info.remote_url ? (
        <p className={`${line} text-muted`}>
          {info.github ? <GitPullRequest size={15} className="mt-0.5 shrink-0" /> : <GitBranch size={15} className="mt-0.5 shrink-0" />}
          <span>
            {info.github ? t('github', { repo: info.github }) : t('linked', { url: info.remote_url })}{' '}
            {!compact && (info.gh_ready ? t('ghReady') : info.github ? t('ghMissing') : '')}
          </span>
        </p>
      ) : (
        <div className="flex flex-wrap items-start gap-2">
          <p className={`${line} min-w-0 flex-1 text-warn`}><AlertTriangle size={15} className="mt-0.5 shrink-0" /> {t('localOnly')}</p>
          {onLink && (
            <button type="button" onClick={onLink} className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-accent px-3 text-[13px] font-medium text-accent-fg hover:brightness-110">
              <GitPullRequest size={14} /> {t('linkButton')}
            </button>
          )}
        </div>
      )}
      {!info.branch_found && (
        <p className={`${line} text-warn`}>
          <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {t('noBranch', { branch, main: info.default_branch || '?' })}
        </p>
      )}
    </div>
  )
}
