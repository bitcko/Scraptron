import { cn } from '@/lib/utils'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'icon'

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-fg shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_2px_rgb(0_0_0/0.14)] hover:brightness-110',
  secondary: 'bg-surface border border-line text-fg shadow-sm hover:bg-surface-2 hover:border-muted/30',
  ghost: 'text-muted hover:bg-fg/[0.06] hover:text-fg',
  danger: 'bg-danger text-danger-fg shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_2px_rgb(0_0_0/0.14)] hover:brightness-110',
}

/**
 * How a button looks. `Button` uses it; a link that acts as a button takes it as its class, so the two never drift apart.
 * Every size is as tall as the inputs and dropdowns (h-8), so a row of controls always lines up; `sm` is only narrower.
 */
export function buttonLook({ variant = 'secondary', size = 'md', className }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cn(
    'inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg font-medium tracking-[-0.005em] whitespace-nowrap transition-[background-color,border-color,color,filter,box-shadow] duration-150 select-none active:brightness-95 disabled:pointer-events-none disabled:opacity-50',
    size === 'sm' && 'px-2.5 text-[12.5px]',
    size === 'md' && 'px-3 text-[13px]',
    size === 'icon' && 'w-8',
    VARIANT[variant],
    className,
  )
}
