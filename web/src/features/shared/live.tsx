import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useRepositories } from '@/composition/repositories'
import { LiveCtx, type LiveListener as Listener } from './live-context'

/** One live event stream for the whole app. Keeps lists fresh and fans events out to open chats. */
export function LiveEventsProvider({ children }: { children: ReactNode }) {
  const { live, auth } = useRepositories()
  const qc = useQueryClient()
  // Only while signed in: the stream answers "sign in first" otherwise, and the browser would retry forever.
  const signedIn = !!useQuery({ queryKey: ['auth'], queryFn: async () => { const r = await auth.status(); if (!r.ok) throw r.error; return r.value }, staleTime: 60_000 }).data?.user
  const listeners = useRef(new Set<Listener>())
  const [connected, setConnected] = useState(false)
  useEffect(
    () =>
      !signedIn ? undefined : live.subscribe(
        (e) => {
          if (e.type === 'session') {
            qc.invalidateQueries({ queryKey: ['sessions'] })
            qc.invalidateQueries({ queryKey: ['history'] })
            // A chat's end moves its task (and says what it left in git).
            qc.invalidateQueries({ queryKey: ['tasks'] })
            qc.invalidateQueries({ queryKey: ['dashboard'] })
            qc.invalidateQueries({ queryKey: ['activity'] })
          }
          if (e.type === 'plan' || e.type === 'session') qc.invalidateQueries({ queryKey: ['plans'] })
          // A plan proposed or decided adds tasks or moves them (stories to the backlog), so boards follow.
          if (e.type === 'plan') qc.invalidateQueries({ queryKey: ['tasks'] })
          // A sprint proposed or decided, its items' progress, its retrospective.
          if (e.type === 'sprint' || e.type === 'session') qc.invalidateQueries({ queryKey: ['sprints'] })
          // Pinned or archived, maybe in another tab.
          if (e.type === 'mark') qc.invalidateQueries({ queryKey: ['history'] })
          if (e.type === 'worker') {
            qc.invalidateQueries({ queryKey: ['workers'] })
            qc.invalidateQueries({ queryKey: ['chat-options'] })
            // What a tool's default model turned out to be shows on its agents.
            qc.invalidateQueries({ queryKey: ['agents'] })
          }
          if (e.type === 'notification') {
            qc.invalidateQueries({ queryKey: ['notifications'] })
            // The manager asked for a change to the company (it comes with a notification).
            qc.invalidateQueries({ queryKey: ['manager-changes'] })
          }
          for (const l of listeners.current) l(e)
        },
        setConnected,
      ),
    [live, qc, signedIn],
  )
  const add = (l: Listener) => {
    listeners.current.add(l)
    return () => void listeners.current.delete(l)
  }
  return <LiveCtx.Provider value={{ add, connected }}>{children}</LiveCtx.Provider>
}
