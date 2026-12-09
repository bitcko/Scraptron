import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'
import { Button } from '../atoms'

/**
 * Under a long list: how much of it is shown, and a button for the next page. Shows nothing once everything is
 * on screen. `total` is left out when the server doesn't say how many there are.
 */
export function LoadMore({ shown, total, more, onMore, loading = false, className }: {
  shown: number
  total?: number
  /** Whether there is more to show. */
  more: boolean
  onMore: () => void
  loading?: boolean
  className?: string
}) {
  const t = useTranslations('Common')
  if (!more) return null
  return (
    <div className={cn('flex flex-wrap items-center justify-center gap-3 py-3', className)}>
      {total !== undefined && (
        <span role="status" className="text-[12.5px] text-muted">
          {t('showing', { shown, total })}
        </span>
      )}
      <Button size="sm" loading={loading} onClick={onMore}>
        {t('loadMore')}
      </Button>
    </div>
  )
}
