import { useCallback, useEffect, useRef, useState } from 'react'
import { AppError, toAppError } from '@/domain/errors/app-error'

export type CommandState = { status: 'idle' } | { status: 'running' } | { status: 'success' } | { status: 'error'; error: AppError }

/** Async write action with explicit state (no loose isLoading booleans). */
export function useCommand<A extends unknown[], R = void>(fn: (...a: A) => Promise<R>) {
  const [state, setState] = useState<CommandState>({ status: 'idle' })
  const fnRef = useRef(fn)
  useEffect(() => {
    fnRef.current = fn
  })

  const execute = useCallback(async (...a: A): Promise<R | undefined> => {
    setState({ status: 'running' })
    try {
      const r = await fnRef.current(...a)
      setState({ status: 'success' })
      return r
    } catch (e) {
      setState({ status: 'error', error: toAppError(e) })
      return undefined
    }
  }, [])

  const reset = useCallback(() => setState({ status: 'idle' }), [])

  return {
    ...state,
    execute,
    reset,
    isRunning: state.status === 'running',
    error: state.status === 'error' ? state.error : null,
  } as const
}
