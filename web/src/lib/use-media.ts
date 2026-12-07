import { useSyncExternalStore } from 'react'

/** Whether a CSS media query matches now, and again whenever that changes (a phone turned, a window resized). */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (change) => {
      const m = window.matchMedia(query)
      m.addEventListener?.('change', change)
      return () => m.removeEventListener?.('change', change)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

/** A phone-sized screen: the layouts that show one thing at a time. */
export const PHONE = '(max-width: 639px)'
