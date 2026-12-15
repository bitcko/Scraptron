import { createContext, useContext, useLayoutEffect } from 'react'

/** Keeps the app's loading screen up until the returned function is called. */
export type Hold = () => () => void

export const FirstLoadCtx = createContext<Hold | null>(null)

/** While `loading`, the first page isn't ready: the app's loading screen stays over it (see `FirstLoad`). */
export function useHoldFirstLoad(loading: boolean) {
  const hold = useContext(FirstLoadCtx)
  useLayoutEffect(() => (loading && hold ? hold() : undefined), [loading, hold])
}
