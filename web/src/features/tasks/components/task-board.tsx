import { AlertTriangle } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { Task } from '@/domain/models'
import { workWarning } from '@/domain/services'

/** A task in review says what its work left in git: a warning when it isn't committed or pushed. */
export function WorkWarning({ task, className = 'mt-1 text-[12px]' }: { task: Task; className?: string }) {
  const t = useTranslations('Tasks.work')
  const key = workWarning(task)
  if (!key) return null
  // Nothing changed is fine for a review; only work left behind is a warning.
  if (key === 'nothing') return <p className={`${className} text-muted`}>{t(key)}</p>
  return <p className={`${className} flex items-center gap-1 font-medium text-warn`}><AlertTriangle size={12} aria-hidden className="shrink-0" /> {t(key, { n: task.work?.commits ?? 0 })}</p>
}
