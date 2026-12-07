import { forwardRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { FloatingPlace } from './use-floating'

/**
 * A popup on top of everything, placed by `useFloating`. Inside a dialog it is put in the dialog itself (not the page),
 * so the dialog's focus trap, Escape and outside-click handling still count it as part of the dialog; elsewhere it goes
 * in the page body, out of any box that would cut it off.
 */
export const Floating = forwardRef<HTMLDivElement, {
  anchor: RefObject<HTMLElement | null>
  place: FloatingPlace | null
  className?: string
  children: ReactNode
  id?: string
  role?: string
  'aria-label'?: string
  onClick?: (e: React.MouseEvent) => void
  onKeyDown?: (e: React.KeyboardEvent) => void
}>(function Floating({ anchor, place, className, children, ...rest }, ref) {
  if (!place) return null
  const host = anchor.current?.closest<HTMLElement>('[data-dialog-content]') ?? document.body
  return createPortal(
    <div ref={ref} data-popup-open className={className} style={{ ...place.style, zIndex: 60 }} {...rest}>
      {children}
    </div>,
    host,
  )
})
