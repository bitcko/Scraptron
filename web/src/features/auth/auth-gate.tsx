import { useEffect, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { AppError } from '@/domain/errors/app-error'
import { QueryState } from '@/features/shared/page'
import { LoginScreen, SetupScreen } from './auth-screens'
import { AUTH_KEY, useAuthStatus } from './use-auth'

/** Shows the app to signed-in people; otherwise first-time setup or sign-in. */
export function AuthGate({ children }: { children: ReactNode }) {
  const t = useTranslations('Auth')
  const status = useAuthStatus()
  const qc = useQueryClient()
  // A request refused for "sign in first" (cookie expired, signed out elsewhere): check again.
  useEffect(
    () =>
      qc.getQueryCache().subscribe((e) => {
        const err = e.query.state.error
        if (e.type === 'updated' && e.query.queryKey[0] !== AUTH_KEY[0] && err instanceof AppError && err.code === 'unauthorized') {
          void qc.invalidateQueries({ queryKey: AUTH_KEY })
        }
      }),
    [qc],
  )
  if (status.isPending || status.error)
    return (
      <div className="mx-auto max-w-md p-10">
        <QueryState loading={status.isPending} error={status.error} onRetry={() => status.refetch()}>
          {null}
        </QueryState>
      </div>
    )
  const s = status.data
  if (s.setup_needed) return s.via_network ? <LoginScreen sub={t('setupElsewhere')} /> : <SetupScreen codeNeeded={s.setup_code_needed} />
  if (!s.user) return <LoginScreen />
  return <>{children}</>
}
