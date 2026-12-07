import { forwardRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { robotIndex } from '@/ui/robot-avatars'
import { RobotFace } from '@/ui/robots'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
const BUTTON: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-fg shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_2px_rgb(0_0_0/0.14)] hover:brightness-110',
  secondary: 'bg-surface border border-line text-fg shadow-sm hover:bg-surface-2 hover:border-muted/30',
  ghost: 'text-muted hover:bg-fg/[0.06] hover:text-fg',
  danger: 'bg-danger text-danger-fg shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_2px_rgb(0_0_0/0.14)] hover:brightness-110',
}

/** `loading`: shows a spinner and blocks clicks while an action runs (the label stays, so the width doesn't jump). */
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md' | 'icon'; loading?: boolean }>(
  ({ className, variant = 'secondary', size = 'md', type = 'button', loading = false, disabled, children, ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg font-medium tracking-[-0.005em] whitespace-nowrap transition-[background-color,border-color,color,filter,box-shadow] duration-150 select-none active:brightness-95 disabled:pointer-events-none disabled:opacity-50',
        size === 'sm' && 'h-7 px-2.5 text-[12.5px]',
        size === 'md' && 'h-8 px-3 text-[13px]',
        size === 'icon' && 'h-8 w-8',
        BUTTON[variant],
        className,
      )}
      {...props}
    >
      {loading && <span aria-hidden className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  ),
)

const field =
  'w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13.5px] shadow-sm transition-[border-color,box-shadow] duration-150 placeholder:text-muted/80 hover:border-muted/40 focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted aria-[invalid=true]:border-danger aria-[invalid=true]:focus:ring-danger/25'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn(field, 'h-8', className)} {...p} />
))
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn(field, 'min-h-20 resize-y', className)} {...p} />
))

/** A password field with a show / hide button. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { showLabel?: string; hideLabel?: string }>(
  ({ className, showLabel = 'Show password', hideLabel = 'Hide password', ...p }, ref) => {
    const [shown, setShown] = useState(false)
    return (
      <span className="relative block">
        <input ref={ref} type={shown ? 'text' : 'password'} className={cn(field, 'h-8 pr-9', className)} {...p} />
        <button
          type="button"
          onClick={() => setShown(!shown)}
          aria-label={shown ? hideLabel : showLabel}
          aria-pressed={shown}
          className="absolute inset-y-0 right-0 grid w-8 cursor-pointer place-items-center rounded-r-lg text-muted hover:text-fg"
        >
          {shown ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      </span>
    )
  },
)

/** Six digits from an authenticator app (or a recovery code when `allowText`). */
export const CodeInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { allowText?: boolean }>(({ className, allowText = false, ...p }, ref) => (
  <input
    ref={ref}
    inputMode={allowText ? 'text' : 'numeric'}
    autoComplete="one-time-code"
    maxLength={allowText ? 12 : 6}
    spellCheck={false}
    className={cn(field, 'h-11 text-center font-mono text-[20px] tracking-[0.35em]', allowText && 'text-[16px] tracking-[0.15em]', className)}
    {...p}
  />
))

/** An on / off switch. */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors disabled:opacity-50',
        checked ? 'bg-accent' : 'bg-line-strong',
      )}
    >
      <span className={cn('inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
    </button>
  )
}

/** Initials for a person ("Sara Nasser" → "SN"); brackets and other marks are skipped. */

export type Tone = 'slate' | 'blue' | 'green' | 'emerald' | 'amber' | 'violet' | 'rose' | 'red'
/** Badge colours come from the theme's own status colours, so every badge stays in the brand palette (and passes its contrast test). */
const TONE: Record<Tone, string> = {
  slate: 'bg-fg/[0.06] text-muted',
  blue: 'bg-info/10 text-info',
  green: 'bg-ok/12 text-ok',
  emerald: 'bg-ok/[0.07] text-ok',
  amber: 'bg-warn/12 text-warn',
  violet: 'bg-accent/10 text-accent',
  rose: 'bg-danger/[0.07] text-danger',
  red: 'bg-danger/12 text-danger',
}

/** A small label. `dot` puts a status dot before it (for statuses, so the colour isn't the only sign). */
export function Badge({ tone = 'slate', dot = false, children, className }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-5 items-center gap-1 rounded-md px-1.5 text-[11.5px] leading-none font-medium whitespace-nowrap', TONE[tone], className)}>
      {dot && <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />}
      {children}
    </span>
  )
}

export function Spinner({ className, label }: { className?: string; label: string }) {
  return <span role="status" aria-label={label} className={cn('inline-block h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent', className)} />
}

/** A round avatar on `color`: one of the robots (`robot:01` …), an emoji, or initials. */
export function Avatar({ text, color, size = 36, className }: { text: string; color: string; size?: number; className?: string }) {
  const robot = robotIndex(text)
  const emoji = !/^[A-Z?]{1,2}$/.test(text)
  return (
    <span
      aria-hidden
      className={cn('inline-grid shrink-0 place-items-center overflow-hidden rounded-full font-semibold text-white select-none', className)}
      style={{ width: size, height: size, background: color, fontSize: emoji ? size * 0.5 : size * 0.36 }}
    >
      {robot === null ? text : <RobotFace index={robot} className="h-[92%] w-[92%]" />}
    </span>
  )
}
