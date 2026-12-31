import { useCallback, useEffect, useRef, useState } from 'react'
import { AppError, toAppError } from '@/domain/errors/app-error'

export type CommandState = { status: 'idle' } | { status: 'running' } | { status: 'success' } | { status: 'error'; error: AppError }

/**
 * What `execute` gives back when the action worked. An action with no answer (a delete) gives `true`, so
 * `undefined` always and only means it failed: a dialog that closes on `!== undefined` closes for those too.
 */
export type Done<R> = R extends void ? true : R

/**
 * Async write action with explicit state (no loose isLoading booleans). `settle` runs after it worked: `execute`
 * answers without waiting for it, so a dialog closes at once, and the action counts as running until it is over.
 */
export function useCommand<A extends unknown[], R = void>(fn: (...a: A) => Promise<R>, settle?: () => Promise<unknown>) {
  const [state, setState] = useState<CommandState>({ status: 'idle' })
  const fnRef = useRef(fn)
  const settleRef = useRef(settle)
  // The latest run decides the state: an earlier one still settling must not end it.
  const run = useRef(0)
  useEffect(() => {
    fnRef.current = fn
    settleRef.current = settle
  })

  const execute = useCallback(async (...a: A): Promise<Done<R> | undefined> => {
    const mine = ++run.current
    const end = (s: CommandState) => {
      if (run.current === mine) setState(s)
    }
    setState({ status: 'running' })
    try {
      const r = await fnRef.current(...a)
      if (settleRef.current) void settleRef.current().catch(() => undefined).then(() => end({ status: 'success' }))
      else end({ status: 'success' })
      return (r === undefined ? true : r) as Done<R>
    } catch (e) {
      end({ status: 'error', error: toAppError(e) })
      return undefined
    }
  }, [])

  const reset = useCallback(() => {
    run.current++
    setState({ status: 'idle' })
  }, [])

  return {
    ...state,
    execute,
    reset,
    isRunning: state.status === 'running',
    error: state.status === 'error' ? state.error : null,
  } as const
}
