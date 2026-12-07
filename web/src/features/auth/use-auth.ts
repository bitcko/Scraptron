import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRepositories } from '@/composition/repositories'
import type { AcceptInput, Me, SetupInput } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useCommand } from '@/features/shared/use-command'

export const AUTH_KEY = ['auth'] as const

/** Who is signed in (and whether the owner account still has to be made). */
export function useAuthStatus() {
  const { auth } = useRepositories()
  return useQuery({ queryKey: AUTH_KEY, queryFn: async () => unwrap(await auth.status()), staleTime: 60_000 })
}

/** The signed-in person (null while signed out). */
export function useMe(): Me | null {
  return useAuthStatus().data?.user ?? null
}

/** Sign-in actions. After each, everything is fetched again as the new person. */
export function useAuthActions() {
  const { auth, people } = useRepositories()
  const qc = useQueryClient()
  const fresh = async () => {
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== AUTH_KEY[0] })
    await qc.invalidateQueries({ queryKey: AUTH_KEY })
  }
  return {
    setup: useCommand(async (i: SetupInput) => {
      const r = unwrap(await auth.setup(i))
      await fresh()
      return r
    }),
    /** Signs in, or returns the two-factor ticket when a code is needed next. */
    login: useCommand(async (email: string, password: string) => {
      const r = unwrap(await auth.login(email, password))
      if (r.kind === 'signed_in') await fresh()
      return r
    }),
    loginCode: useCommand(async (ticket: string, code: string) => {
      const r = unwrap(await auth.loginCode(ticket, code))
      await fresh()
      return r
    }),
    logout: useCommand(async () => {
      unwrap(await auth.logout())
      await fresh()
    }),
    accept: useCommand(async (token: string, i: AcceptInput) => {
      const r = unwrap(await people.accept(token, i))
      await fresh()
      return r
    }),
  } as const
}
