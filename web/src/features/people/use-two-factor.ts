import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** Whether two-factor sign-in is on for you, and a refresh of the sign-in queries after a change. */
export function useTwoFactorStatus() {
  const { auth } = useRepositories()
  const qc = useQueryClient()
  const status = useQuery({ queryKey: ['auth', '2fa'], queryFn: async () => unwrap(await auth.twoFactor()) })
  return {
    status,
    refresh: () => qc.invalidateQueries({ queryKey: ['auth'] }),
  } as const
}

/** Turning two-factor sign-in on (password, then a code from the app), off, and making new recovery codes. */
export function useTwoFactorActions() {
  const { auth } = useRepositories()
  const t = useTranslations()
  return {
    start: useAction(async (pw: string) => unwrap(await auth.startTwoFactor(pw))),
    enable: useAction(async (c: string) => unwrap(await auth.enableTwoFactor(c)), () => t('Security.turnedOn')),
    disable: useAction(async (password: string, code: string) => unwrap(await auth.disableTwoFactor(password, code.trim())), () => t('Security.turnedOff')),
    newCodes: useAction(async (password: string) => unwrap(await auth.newRecoveryCodes(password))),
  } as const
}
