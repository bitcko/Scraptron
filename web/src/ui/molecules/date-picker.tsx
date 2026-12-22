import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Clock, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'
import { Button } from '../atoms'
import { addDays, addMonths, dateToDay, dayToDate, firstWeekday, monthWeeks } from './calendar'
import { Floating } from './floating'
import { useFloating } from './use-floating'

interface PickerProps {
  value: string
  onChange: (value: string) => void
  /** What it picks ("Due"); read out with the value. */
  label: string
  placeholder?: string
  disabled?: boolean
  className?: string
}

const lang = () => (typeof navigator === 'undefined' ? 'en' : navigator.language)
const longDay = (day: string) => dayToDate(day).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
const shortDay = (day: string) => dayToDate(day).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

/** A day: a button with the date that opens a month to pick from. `value` is `YYYY-MM-DD`, or empty for none. */
export function DatePicker({ value, onChange, ...p }: PickerProps) {
  return (
    <Picker {...p} shown={value && shortDay(value)} icon={<CalendarDays size={14} />} width={252} height={330} onClear={value ? () => onChange('') : undefined}>
      {(close) => (
        <Calendar
          value={value}
          onPick={(d) => {
            onChange(d)
            close()
          }}
        />
      )}
    </Picker>
  )
}

/** A time of day, `HH:mm`. `step` is the minutes between choices; 60 leaves only the hours. */
export function TimePicker({ value, onChange, step = 5, ...p }: PickerProps & { step?: number }) {
  return (
    <Picker {...p} shown={value} icon={<Clock size={14} />} width={step >= 60 ? 96 : 152} height={270}>
      {(close) => (
        <Times
          value={value}
          step={step}
          focus
          onPick={(v, done) => {
            onChange(v)
            if (done) close()
          }}
        />
      )}
    </Picker>
  )
}

/** A day and, if you want one, a time on it: `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, or empty for none. */
export function DateTimePicker({ value, onChange, step = 5, ...p }: PickerProps & { step?: number }) {
  const t = useTranslations('Picker')
  const [day = '', time = ''] = value.split('T')
  return (
    <Picker {...p} shown={value && [shortDay(day), time].filter(Boolean).join(', ')} icon={<CalendarDays size={14} />} width={356} height={350} onClear={value ? () => onChange('') : undefined}>
      {(close) => (
        <>
          <div className="flex min-w-0">
            <Calendar value={day} onPick={(d) => onChange(time ? `${d}T${time}` : d)} />
            <div className="min-w-0 flex-1 border-l border-line">
              <Times value={time} step={step} onPick={(v) => onChange(`${day || dateToDay(new Date())}T${v}`)} />
            </div>
          </div>
          <div className="flex items-center gap-2 border-t border-line px-2.5 py-2">
            <span className="min-w-0 flex-1 text-[12px] text-muted">{time ? '' : t('anyTime')}</span>
            {/* It goes away once clicked, so the keyboard moves on to Done rather than out of the popup. */}
            {time && <Button size="sm" variant="ghost" onClick={(e) => { (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus(); onChange(day) }}>{t('noTime')}</Button>}
            <Button size="sm" variant="primary" onClick={close}>{t('done')}</Button>
          </div>
        </>
      )}
    </Picker>
  )
}

/** The button with the value, and the popup it opens. */
function Picker({ label, shown, placeholder, icon, width, height, disabled, className, onClear, children }: Omit<PickerProps, 'value' | 'onChange'> & {
  shown: string
  icon: ReactNode
  width: number
  height: number
  onClear?: () => void
  children: (close: () => void) => ReactNode
}) {
  const t = useTranslations('Picker')
  const id = useId()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const place = useFloating(trigger, open, { width, preferred: height })
  const close = () => setOpen(false)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      const at = e.target as Node
      if (!root.current?.contains(at) && !popup.current?.contains(at)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    const button = trigger.current
    return () => {
      document.removeEventListener('pointerdown', away)
      // The popup took the focus with it: back to the button.
      if (!document.activeElement || document.activeElement === document.body) button?.focus()
    }
  }, [open])
  // Once it is placed, the keyboard is in it: on the picked day or time.
  const placed = !!place
  useEffect(() => {
    if (placed) popup.current?.querySelector<HTMLElement>('[data-start]')?.focus()
  }, [placed])

  return (
    <div ref={root} className={cn('relative', className)} data-popup-open={open || undefined}>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`${label}: ${shown || placeholder || t('none')}`}
        onClick={() => setOpen(!open)}
        className={cn(
          'flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface pr-2 pl-2.5 text-left text-[13.5px] shadow-sm transition-[border-color,box-shadow] duration-150 hover:border-muted/40 focus:border-accent focus:ring-3 focus:ring-accent/15 focus:outline-none disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted',
          open && 'border-accent ring-3 ring-accent/15',
          onClear && 'pr-8',
        )}
      >
        <span aria-hidden className="shrink-0 text-muted">{icon}</span>
        <span className={cn('min-w-0 flex-1 truncate tabular-nums', !shown && 'text-muted')}>{shown || placeholder || t('none')}</span>
      </button>
      {onClear && !disabled && (
        <button
          type="button"
          aria-label={t('clear', { label })}
          title={t('clear', { label })}
          onClick={() => {
            onClear()
            trigger.current?.focus()
          }}
          className="absolute top-1 right-1 grid h-6 w-6 cursor-pointer place-items-center rounded-md text-muted hover:bg-fg/[0.06] hover:text-fg"
        >
          <X size={13} />
        </button>
      )}
      {open && (
        <Floating
          ref={popup}
          anchor={trigger}
          place={place}
          id={id}
          role="dialog"
          aria-label={label}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return
            e.preventDefault()
            close()
          }}
          className="overflow-hidden rounded-xl border border-line bg-surface-3 shadow-xl"
        >
          <div className="overflow-y-auto" style={{ maxHeight: place?.room }}>{children(close)}</div>
        </Floating>
      )}
    </div>
  )
}

/** One month. Arrows move by day and week, Page Up and Down by month (with Shift, by year), Home and End in the week. */
function Calendar({ value, onPick }: { value: string; onPick: (day: string) => void }) {
  const t = useTranslations('Picker')
  const [today] = useState(() => dateToDay(new Date()))
  /** The day the keyboard is on; its month is the one shown. */
  const [at, setAt] = useState(value || today)
  const grid = useRef<HTMLTableElement>(null)
  const moved = useRef(false)
  const first = firstWeekday(lang())
  const weeks = monthWeeks(at, first)

  useEffect(() => {
    if (moved.current) grid.current?.querySelector<HTMLElement>('[data-start]')?.focus()
    moved.current = false
  }, [at])
  const go = (day: string) => {
    moved.current = true
    setAt(day)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const col = weeks.find((w) => w.includes(at))!.indexOf(at)
    const by: Record<string, () => string> = {
      ArrowLeft: () => addDays(at, -1), ArrowRight: () => addDays(at, 1), ArrowUp: () => addDays(at, -7), ArrowDown: () => addDays(at, 7),
      Home: () => addDays(at, -col), End: () => addDays(at, 6 - col),
      PageUp: () => addMonths(at, e.shiftKey ? -12 : -1), PageDown: () => addMonths(at, e.shiftKey ? 12 : 1),
    }
    const next = by[e.key]
    if (!next) return
    e.preventDefault()
    go(next())
  }
  const jump = (name: 'prevYear' | 'prevMonth' | 'nextMonth' | 'nextYear', months: number, icon: ReactNode) => (
    <button type="button" aria-label={t(name)} title={t(name)} onClick={() => setAt(addMonths(at, months))} className="grid h-7 w-6 cursor-pointer place-items-center rounded-md text-muted hover:bg-fg/[0.06] hover:text-fg">{icon}</button>
  )

  return (
    <div className="shrink-0 p-2.5">
      <div className="mb-1.5 flex items-center">
        {jump('prevYear', -12, <ChevronsLeft size={14} />)}
        {jump('prevMonth', -1, <ChevronLeft size={14} />)}
        <p aria-live="polite" className="flex-1 text-center text-[13px] font-semibold">{dayToDate(at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</p>
        {jump('nextMonth', 1, <ChevronRight size={14} />)}
        {jump('nextYear', 12, <ChevronsRight size={14} />)}
      </div>
      <table ref={grid} role="grid" onKeyDown={onKeyDown} className="border-collapse">
        <thead>
          <tr>
            {weeks[0]!.map((d) => (
              <th key={d} scope="col" abbr={dayToDate(d).toLocaleDateString(undefined, { weekday: 'long' })} className="h-7 w-8 text-center text-[11px] font-medium text-muted">
                {dayToDate(d).toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((w) => (
            <tr key={w[0]}>
              {w.map((d) => (
                <td key={d} role="gridcell" aria-selected={d === value} className="p-0">
                  <button
                    type="button"
                    tabIndex={d === at ? 0 : -1}
                    data-start={d === at || undefined}
                    aria-label={longDay(d)}
                    aria-current={d === today ? 'date' : undefined}
                    onClick={() => {
                      go(d)
                      onPick(d)
                    }}
                    className={cn(
                      'grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-[12.5px] tabular-nums hover:bg-fg/[0.07]',
                      d.slice(0, 7) !== at.slice(0, 7) && 'text-muted/70',
                      d === today && 'font-semibold text-accent ring-1 ring-accent/50 ring-inset',
                      d === value && 'bg-accent font-semibold text-accent-fg hover:bg-accent',
                    )}
                  >
                    {Number(d.slice(8))}
                  </button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <Button size="sm" variant="ghost" className="mt-1 w-full" onClick={() => { go(today); onPick(today) }}>{t('today')}</Button>
    </div>
  )
}

const two = (n: number) => String(n).padStart(2, '0')

/** Hours and minutes side by side. `onPick`'s `done` is true once nothing is left to choose. */
function Times({ value, step, focus, onPick }: { value: string; step: number; focus?: boolean; onPick: (time: string, done: boolean) => void }) {
  const t = useTranslations('Picker')
  const [h = '', m = ''] = value.split(':')
  const minutes = Array.from({ length: Math.ceil(60 / step) }, (_, i) => two(i * step))
  // A time off the step (set elsewhere) still shows as picked.
  if (m && !minutes.includes(m)) minutes.push(m)
  return (
    <div className="flex h-full">
      <Column label={t('hour')} items={Array.from({ length: 24 }, (_, i) => two(i))} value={h} suffix={step >= 60 ? ':00' : ''} start={focus} onPick={(v, final) => onPick(`${v}:${step >= 60 ? '00' : m || '00'}`, final && step >= 60)} />
      {step < 60 && <Column label={t('minutes')} items={minutes.sort()} value={m} onPick={(v, final) => onPick(`${h || '09'}:${v}`, final && !!h)} />}
    </div>
  )
}

function Column({ label, items, value, suffix = '', start, onPick }: { label: string; items: string[]; value: string; suffix?: string; start?: boolean; /** `final`: clicked or Enter, not passed over with the arrows. */ onPick: (v: string, final: boolean) => void }) {
  const id = useId()
  const list = useRef<HTMLUListElement>(null)
  // The picked one (or 9 o'clock) is in the middle when it opens. Set directly: a smooth scroll would race the popup.
  useEffect(() => {
    const el = list.current
    const li = el?.children[Math.max(0, items.indexOf(value || '09'))] as HTMLElement | undefined
    if (el && li) el.scrollTo?.({ top: li.offsetTop - el.clientHeight / 2 + li.offsetHeight / 2, behavior: 'instant' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <p aria-hidden className="border-b border-line py-1.5 text-center text-[11px] font-medium text-muted">{label}</p>
      <ul
        ref={list}
        role="listbox"
        tabIndex={0}
        data-start={start || undefined}
        aria-label={label}
        aria-activedescendant={value ? `${id}-${value}` : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            onPick(value || items[0]!, true)
            return
          }
          const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
          if (!step) return
          e.preventDefault()
          const from = items.indexOf(value)
          onPick(items[from < 0 ? 0 : (from + step + items.length) % items.length]!, false)
        }}
        className="relative h-[238px] overflow-y-auto p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-inset"
      >
        {items.map((x) => (
          <li
            key={x}
            id={`${id}-${x}`}
            role="option"
            aria-selected={x === value}
            onClick={() => onPick(x, true)}
            className={cn('cursor-pointer rounded-md py-1.5 text-center text-[13px] tabular-nums hover:bg-fg/[0.07]', x === value && 'bg-accent font-semibold text-accent-fg hover:bg-accent')}
          >
            {x}{suffix}
          </li>
        ))}
      </ul>
    </div>
  )
}
