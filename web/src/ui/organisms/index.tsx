import * as RDialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useCallback, useState, type CSSProperties, type ReactNode } from 'react'
import { Toaster as Sonner } from 'sonner'
import { cn } from '@/lib/utils'
import { Button } from '../atoms'
import { ConfirmCtx, type ConfirmOptions } from './confirm'

export function Dialog({ open, onOpenChange, title, description, children, wide, full, closeLabel }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  title: string
  description?: string
  children: ReactNode
  wide?: boolean
  /** Room for two columns. */
  full?: boolean
  closeLabel: string
}) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-40 bg-[rgb(10_11_22/0.45)] backdrop-blur-[2px]" />
        <RDialog.Content
          data-dialog-content
          // Escape in an open dropdown closes the dropdown, and in a text being edited stops the edit, not the dialog.
          onEscapeKeyDown={(e) => {
            if ((e.target as Element | null)?.closest?.('[data-popup-open],[data-editing]')) e.preventDefault()
          }}
          // Centred without a transform, so a dropdown inside (`position: fixed`) is placed against the window.
          className={cn(
            'fixed inset-0 z-50 m-auto flex h-fit max-h-[90vh] w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-line bg-surface-3 shadow-2xl',
            // A phone shows it as a sheet from the bottom, above the keyboard and the home bar.
            'max-sm:mb-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:rounded-b-none',
            full ? 'max-w-5xl' : wide ? 'max-w-2xl' : 'max-w-lg',
          )}
        >
          {/* The title stays put; only the body scrolls, and a DialogFooter in it sticks to the bottom. */}
          <div className="flex shrink-0 items-start gap-3 px-5 pt-5 pb-4">
            <div className="min-w-0 flex-1">
              <RDialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">{title}</RDialog.Title>
              <RDialog.Description className={description ? 'mt-0.5 text-[13px] text-muted' : 'sr-only'}>{description ?? title}</RDialog.Description>
            </div>
            <RDialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label={closeLabel}>
                <X size={16} />
              </Button>
            </RDialog.Close>
          </div>
          <div data-dialog-body className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {children}
          </div>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  )
}

/**
 * The dialog's buttons. It sticks to the bottom of the dialog while the body scrolls, so they are always in reach.
 * Put it last in the dialog (or last in its form).
 */
export function DialogFooter({ children }: { children: ReactNode }) {
  return (
    <div
      data-dialog-footer
      className={cn(
        // Sticky stops at the body's padding, so it is pulled down by that much to sit on the dialog's edge.
        'sticky -bottom-5 z-10 -mx-5 mt-5 -mb-5 flex flex-wrap justify-end gap-2 border-t border-line bg-surface-3 px-5 py-3.5',
        'max-sm:bottom-[calc(-1*max(1.25rem,env(safe-area-inset-bottom)))] max-sm:mb-[calc(-1*max(1.25rem,env(safe-area-inset-bottom)))] max-sm:pb-[max(1rem,env(safe-area-inset-bottom))]',
      )}
    >
      {children}
    </div>
  )
}

// ----- confirm dialog (promise based) -----

export function ConfirmProvider({ children, closeLabel }: { children: ReactNode; closeLabel: string }) {
  const [req, setReq] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null)
  const ask = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setReq({ ...o, resolve })), [])
  const done = (v: boolean) => {
    req?.resolve(v)
    setReq(null)
  }
  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      <Dialog open={!!req} onOpenChange={(o) => !o && done(false)} title={req?.title ?? ''} description={req?.body} closeLabel={closeLabel}>
        <DialogFooter>
          <Button onClick={() => done(false)}>{req?.cancel}</Button>
          <Button variant={req?.danger ? 'danger' : 'primary'} onClick={() => done(true)}>
            {req?.confirm}
          </Button>
        </DialogFooter>
      </Dialog>
    </ConfirmCtx.Provider>
  )
}

/** Sonner's plain toasts in the theme's floating surface; success and error keep their colours. */
const TOAST_LOOK = {
  '--normal-bg': 'var(--surface-3)',
  '--normal-border': 'var(--line)',
  '--normal-text': 'var(--fg)',
  '--border-radius': 'var(--corner-lg)',
} as CSSProperties

export function Toaster() {
  return <Sonner position="bottom-right" richColors closeButton visibleToasts={5} theme="system" style={TOAST_LOOK} toastOptions={{ style: { fontFamily: 'var(--sans)', fontSize: 13, boxShadow: 'var(--elevation-float)' } }} />
}
