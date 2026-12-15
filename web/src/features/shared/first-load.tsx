import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { useTranslations } from 'use-intl'
import { SpaceLoader } from '@/ui/molecules'
import { FirstLoadCtx, type Hold } from './first-load-context'

/** A first page slower than this opens anyway, with its own skeleton, so the menu is never out of reach for long. */
const LONGEST_MS = 4000

/**
 * The app's loading screen, from the start until the first page has its code and data: one screen instead of a
 * skeleton for the sign-in check and another for the page. It goes once; later pages show their own skeletons.
 */
export function FirstLoad({ waiting, children }: { waiting: boolean; children: ReactNode }) {
  const t = useTranslations('Common')
  const holds = useRef(0)
  const [changes, changed] = useReducer((n: number) => n + 1, 0)
  const [open, setOpen] = useState(false)
  const hold = useCallback<Hold>(() => {
    holds.current += 1
    changed()
    return () => {
      holds.current -= 1
      changed()
    }
  }, [])
  // The page under it says in its own layout effects (which run first) whether it still loads, so this can only be
  // known after a commit. Before paint: a page that is ready at once never shows the loading screen.
  useLayoutEffect(() => {
    if (!open && !waiting && holds.current === 0) setOpen(true)
  }, [open, waiting, changes])
  useEffect(() => {
    if (waiting) return
    const timer = setTimeout(() => setOpen(true), LONGEST_MS)
    return () => clearTimeout(timer)
  }, [waiting])
  return (
    <FirstLoadCtx.Provider value={hold}>
      {!open && <SpaceLoader label={t('loadingApp')} />}
      {children}
    </FirstLoadCtx.Provider>
  )
}
