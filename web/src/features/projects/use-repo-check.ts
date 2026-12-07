import { useCallback, useRef, useState } from 'react'
import { useRepositories } from '@/composition/repositories'
import type { RepoCheck } from '@/domain/models'

type Input = { repo_url: string; branch?: string; worker_id?: string | null; project_id?: string }

/** Runs a repository check on a worker and keeps the last answer (for the inputs it was asked with). */
export function useRepoCheck() {
  const { workers } = useRepositories()
  type State = { key: string; loading: boolean; check?: RepoCheck; error?: unknown }
  const [state, setState] = useState<State>({ key: '', loading: false })
  const last = useRef<{ key: string; ticket: object; answer: Promise<State> } | null>(null)
  const keyOf = (i: Input) => `${i.repo_url.trim()}|${i.branch ?? ''}|${i.worker_id ?? ''}`
  /** `again`: ask the worker even if it was just asked the same (the Check button, a changed link). */
  const run = useCallback(
    (i: Input, { again = false }: { again?: boolean } = {}) => {
      const key = keyOf(i)
      // The same question again, such as leaving the field after the Check button, gets the same answer.
      // Asking again would swap the answer for "Checking…", move the buttons below it under the mouse
      // and lose the click on Create.
      if (!again && last.current?.key === key) return last.current.answer
      const ticket = {}
      const answer = (async (): Promise<State> => {
        setState({ key, loading: true })
        const r = await workers.checkRepo(i)
        const next: State = r.ok ? { key, loading: false, check: r.value } : { key, loading: false, error: r.error }
        // An older question answered late doesn't replace the answer to a newer one.
        if (last.current?.ticket === ticket) setState(next)
        return next
      })()
      last.current = { key, ticket, answer }
      return answer
    },
    [workers],
  )
  return {
    ...state,
    run,
    keyOf,
    reset: () => {
      last.current = null
      setState({ key: '', loading: false })
    },
  }
}
