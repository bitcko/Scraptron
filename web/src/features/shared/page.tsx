import type { ReactNode } from 'react'
import { useTranslations } from 'use-intl'
import { Button } from '@/ui/atoms'
import { LoadingSkeleton, type SkeletonVariant } from '@/ui/molecules'
import { errorMessage } from '@/ui/error-message'
import { useHoldFirstLoad } from './first-load-context'

/**
 * Standard loading / error / content switch for a screen. While loading it shows `skeleton`, grey shapes in the
 * layout the screen is about to show, so the page doesn't jump when the data comes.
 */
export function QueryState({ loading, error, onRetry, skeleton = 'list', children }: { loading: boolean; error: unknown; onRetry?: () => void; skeleton?: SkeletonVariant; children: ReactNode }) {
  const t = useTranslations()
  useHoldFirstLoad(loading)
  if (loading) return <LoadingSkeleton variant={skeleton} label={t('Common.loading')} />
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
