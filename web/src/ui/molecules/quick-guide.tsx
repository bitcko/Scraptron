import { CircleHelp, ExternalLink, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Floating } from './floating'
import { useFloating } from './use-floating'

/**
 * A page's help: a small ? beside its title. Pointing at it (or focusing it) shows a one-line tip; pressing it
 * opens the page's quick guide, a few steps and a link to the full docs. Escape, the close button or a press
 * outside closes it.
 */
export function QuickGuide({ title, tip, steps, docs, docsLabel, label, closeLabel }: {
  /** The guide's heading, like "Workers: quick guide". */
  title: string
  /** One line shown on hover or focus. */
  tip: string
  steps: readonly string[]
  /** The docs page on scraptron.com that says more. */
  docs?: string
  docsLabel: string
  /** The ?'s accessible name. */
  label: string
  closeLabel: string
}) {
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const tipId = useId()
  const panelId = useId()
  const tipPlace = useFloating(button, hover && !open, { width: 260, preferred: 60 })
  const panelPlace = useFloating(button, open, { width: 340, preferred: 320 })

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      const t = e.target as Node
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-describedby={hover && !open ? tipId : undefined}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((o) => !o)}
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <CircleHelp size={16} aria-hidden />
      </button>
      <Floating anchor={button} place={tipPlace} id={tipId} role="tooltip" className="pointer-events-none rounded-lg border border-line bg-surface px-3 py-2 text-[12px] leading-snug text-fg shadow-lg">
        {tip}
      </Floating>
      <Floating
        ref={panel}
        anchor={button}
        place={panelPlace}
        id={panelId}
        role="dialog"
        aria-label={title}
        className="overflow-auto rounded-xl border border-line bg-surface p-4 text-[13px] shadow-xl"
      >
        <div className="mb-2 flex items-start gap-2">
          <p className="flex-1 font-semibold tracking-[-0.01em]">{title}</p>
          <button type="button" aria-label={closeLabel} onClick={() => setOpen(false)} className="grid h-6 w-6 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
            <X size={14} aria-hidden />
          </button>
        </div>
        <ol className="grid list-decimal gap-1.5 pl-5 text-fg/90 marker:text-muted">
          {steps.map((s) => <li key={s}>{s}</li>)}
        </ol>
        {docs && (
          <a href={docs} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 font-medium text-accent hover:underline">
            {docsLabel} <ExternalLink size={13} aria-hidden />
          </a>
        )}
      </Floating>
    </>
  )
}
