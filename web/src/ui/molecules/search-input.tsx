import { Search, X } from 'lucide-react'
import { useRef } from 'react'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'
import { Button, Input } from '../atoms'

/**
 * The search box of a list: a search icon, a clear button once something is typed, and Escape clears it (inside
 * a dialog, the first Escape clears the box and the second closes the dialog). Filters as you type.
 */
export function SearchInput({ value, onChange, label, placeholder, className, inputClassName }: {
  value: string
  onChange: (value: string) => void
  /** The box's accessible name (and its placeholder when none is given). */
  label: string
  placeholder?: string
  className?: string
  inputClassName?: string
}) {
  const t = useTranslations('Common')
  const box = useRef<HTMLInputElement>(null)
  return (
    <div className={cn('relative', className)}>
      <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted" />
      <Input
        ref={box}
        type="search"
        aria-label={label}
        placeholder={placeholder ?? label}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !value) return
          e.stopPropagation()
          onChange('')
        }}
        // The browser's own clear button is hidden: ours looks the same everywhere.
        className={cn('pr-8 pl-8 [&::-webkit-search-cancel-button]:appearance-none', inputClassName)}
      />
      {value && (
        <button
          type="button"
          aria-label={t('clearSearch')}
          title={t('clearSearch')}
          onClick={() => {
            onChange('')
            box.current?.focus()
          }}
          className="absolute top-1/2 right-1.5 grid h-6 w-6 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
        >
          <X size={13} />
        </button>
      )}
    </div>
  )
}

/** What a list shows when its search finds nothing: the words searched for and a way back to the whole list. */
export function NoResults({ query, onClear, className }: { query: string; onClear: () => void; className?: string }) {
  const t = useTranslations('Common')
  return (
    <div role="status" className={cn('flex flex-col items-center gap-2 rounded-xl border border-dashed border-line px-6 py-10 text-center', className)}>
      <Search size={18} aria-hidden className="text-muted" />
      <p className="font-medium break-all">{t('noResults', { q: query.trim() })}</p>
      <p className="max-w-sm text-[13px] text-muted">{t('noResultsBody')}</p>
      <Button size="sm" className="mt-1" onClick={onClear}>
        <X size={13} /> {t('clearSearch')}
      </Button>
    </div>
  )
}
