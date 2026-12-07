import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'

/** Space kept between a popup and its trigger, and between a popup and the window's edge. */
const GAP = 4
const EDGE = 8

export interface FloatingPlace {
  /** Where the popup goes, in window coordinates (`position: fixed`). */
  style: CSSProperties
  /** The most height the popup may take on the side it opened on. */
  room: number
  /** It opened above the trigger. */
  up: boolean
}

/**
 * Places a popup next to its trigger, below it or (when there is more room) above it, kept inside the window and,
 * sideways, inside its dialog. It follows the trigger while anything scrolls or the window changes size, so a dropdown
 * in a scrolling dialog body stays on its field and is never cut off by the dialog.
 */
export function useFloating(trigger: RefObject<HTMLElement | null>, open: boolean, { minWidth = 0, width, preferred = 320 }: {
  /** The narrowest the popup may be; it is at least as wide as the trigger otherwise. */
  minWidth?: number
  /** A fixed width, in place of the trigger's. */
  width?: number
  /** The height it would like; it opens upwards only when the space below is shorter than this. */
  preferred?: number
} = {}): FloatingPlace | null {
  const [place, setPlace] = useState<FloatingPlace | null>(null)

  useLayoutEffect(() => {
    if (!open) return
    const measure = () => {
      const el = trigger.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight
      const below = vh - r.bottom - GAP - EDGE
      const above = r.top - GAP - EDGE
      const up = below < preferred && above > below
      // Sideways it stays inside its dialog (or the window), lined up with the trigger's left or, failing that, right edge.
      const dialog = el.closest('[data-dialog-content]')?.getBoundingClientRect()
      const box = dialog && dialog.width > 2 * EDGE ? dialog : undefined
      const minX = box ? Math.max(EDGE, box.left + EDGE) : EDGE
      const maxX = box ? Math.min(vw - EDGE, box.right - EDGE) : vw - EDGE
      const w = Math.min(width ?? Math.max(r.width, minWidth), maxX - minX)
      const left = r.left + w <= maxX ? Math.max(minX, r.left) : Math.max(minX, Math.min(r.right, maxX) - w)
      const style: CSSProperties = up
        ? { position: 'fixed', left, width: w, bottom: vh - r.top + GAP }
        : { position: 'fixed', left, width: w, top: r.bottom + GAP }
      setPlace({ style, room: Math.max(0, up ? above : below), up })
    }
    measure()
    window.addEventListener('resize', measure)
    // Capture: a scroll inside the dialog body (or any other box) moves the trigger too.
    window.addEventListener('scroll', measure, true)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [open, trigger, minWidth, width, preferred])

  // Measured again before paint each time it opens, so an old place never shows.
  return open ? place : null
}
