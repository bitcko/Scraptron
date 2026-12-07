import { useTranslations } from 'use-intl'
import type { Share } from '@/domain/models'

/** The words of `ShareSummary`, for places that need a plain string (the invite page). */
export function useShareSummary() {
  const t = useTranslations('Share')
  return (share: Share, who?: string) => {
    if (share.access === 'view') return who ? t('summaryViewFor', { who }) : t('summaryView')
    const values = {
      tools: share.providers.map((p) => t(`tool.${p}`)).join(', '),
      mode: t(`mode.${share.max_permission_mode}`),
      n: share.max_sessions,
      projects: share.project_ids === null ? t('anyProject') : t('someProjects', { n: share.project_ids.length }),
    }
    const caps = [share.cap_turns != null ? t('capTurnsShort', { n: share.cap_turns }) : null, share.cap_hours != null ? t('capHoursShort', { n: share.cap_hours }) : null]
    return [who ? t('summaryRunFor', { ...values, who }) : t('summaryRun', values), ...caps].filter(Boolean).join(' · ')
  }
}
