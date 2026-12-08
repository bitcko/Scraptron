import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** One grey shape where content will be. Hidden from screen readers; `LoadingSkeleton` says "Loading" once. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-md bg-surface-2 motion-reduce:animate-none', className)} />
}

/** The page shapes a screen can wait in, each roughly the layout it is about to show, so nothing jumps. */
export type SkeletonVariant = 'list' | 'cards' | 'detail' | 'board' | 'dashboard' | 'chat' | 'block' | 'lines' | 'form'

function CardShape({ lines = 2 }: { lines?: number }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-center gap-3">
        <Skeleton className="h-9 w-9 rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-3.5 w-2/5" />
          <Skeleton className="h-3 w-1/4" />
        </div>
      </div>
      <div className="mt-4 space-y-2">
        {Array.from({ length: lines }, (_, i) => (
          <Skeleton key={i} className={cn('h-3', i === lines - 1 ? 'w-3/5' : 'w-full')} />
        ))}
      </div>
    </div>
  )
}

function Rows({ count }: { count: number }) {
  return (
    <div className="divide-y divide-line rounded-xl border border-line bg-surface">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <Skeleton className="h-8 w-8 rounded-full" />
          <Skeleton className="h-3.5 flex-1" />
          <Skeleton className="h-3.5 w-20" />
        </div>
      ))}
    </div>
  )
}

const SHAPES: Record<SkeletonVariant, () => ReactNode> = {
  list: () => <Rows count={6} />,
  cards: () => (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 6 }, (_, i) => <CardShape key={i} />)}
    </div>
  ),
  detail: () => (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Skeleton className="h-12 w-12 rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-3.5 w-1/4" />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2"><CardShape lines={4} /><CardShape lines={3} /></div>
        <CardShape lines={5} />
      </div>
    </div>
  ),
  board: () => (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {Array.from({ length: 4 }, (_, c) => (
        <div key={c} className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <Skeleton className="h-3.5 w-1/2" />
          {Array.from({ length: 3 - (c % 2) }, (_, i) => <Skeleton key={i} className="h-16 w-full" />)}
        </div>
      ))}
    </div>
  ),
  dashboard: () => (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => <CardShape key={i} lines={4} />)}
      </div>
    </div>
  ),
  chat: () => (
    <div className="space-y-4">
      {[['w-2/3', ''], ['w-1/2', 'ml-auto'], ['w-3/4', ''], ['w-2/5', 'ml-auto']].map(([w, side], i) => (
        <Skeleton key={i} className={cn('h-14 rounded-xl', w, side)} />
      ))}
    </div>
  ),
  block: () => <Skeleton className="h-full min-h-[60vh] w-full rounded-xl" />,
  lines: () => (
    <div className="space-y-2.5">
      {['w-full', 'w-11/12', 'w-4/5', 'w-2/3'].map((w) => <Skeleton key={w} className={cn('h-3', w)} />)}
    </div>
  ),
  form: () => (
    <div className="space-y-5">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="space-y-1.5">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-9 w-full rounded-lg" />
        </div>
      ))}
    </div>
  ),
}

/**
 * What a screen shows while its data loads: grey shapes in the layout it is about to show, so the page doesn't
 * jump when the data comes. Screen readers hear `label` once (a `status`), not the shapes.
 */
export function LoadingSkeleton({ variant = 'list', label, className }: { variant?: SkeletonVariant; label: string; className?: string }) {
  const Shape = SHAPES[variant]
  return (
    <div role="status" aria-label={label} aria-busy="true" className={cn('w-full', className)}>
      <span className="sr-only">{label}</span>
      <Shape />
    </div>
  )
}
