import type { ReactNode } from 'react'
import { useTranslations } from 'use-intl'
import { Button, Spinner } from '@/ui/atoms'
import { errorMessage } from '@/ui/error-message'

/** Standard loading / error / content switch for a screen. */
export function QueryState({ loading, error, onRetry, children }: { loading: boolean; error: unknown; onRetry?: () => void; children: ReactNode }) {
  const t = useTranslations()
  if (loading)
    return (
      <div className="flex items-center gap-2 p-6 text-muted">
        <Spinner label={t('Common.loading')} /> {t('Common.loading')}
      </div>
    )
  if (error)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-danger/30 bg-danger/5 p-4 text-danger">
        <span className="flex-1">{errorMessage(error, t)}</span>
        {onRetry && (
          <Button size="sm" onClick={onRetry}>
            {t('Common.retry')}
          </Button>
        )}
      </div>
    )
  return <>{children}</>
}
