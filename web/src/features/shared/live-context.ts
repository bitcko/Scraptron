import { createContext, useContext, useEffect, useRef } from 'react'
import type { LiveEvent } from '@/domain/models'

export type LiveListener = (e: LiveEvent) => void

/** Filled by `LiveEventsProvider` (`live.tsx`); kept apart from it so fast refresh keeps working. */
export const LiveCtx = createContext<{ add: (l: LiveListener) => () => void; connected: boolean } | null>(null)

/** Calls `listener` with every live event while the component is mounted. */
export function useLiveEvent(listener: LiveListener) {
  const ctx = useContext(LiveCtx)
  const ref = useRef(listener)
  useEffect(() => {
    ref.current = listener
  })
  useEffect(() => ctx?.add((e) => ref.current(e)), [ctx])
}

/** Whether the live event stream is connected. */
export const useLiveConnected = () => useContext(LiveCtx)?.connected ?? false
