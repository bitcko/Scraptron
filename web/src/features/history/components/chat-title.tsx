import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'

/** A chat's name being changed: Enter or leaving the box keeps it, Escape doesn't. */
export function ChatTitleInput({ title, onDone, className }: { title: string; onDone: (title: string | null) => void; className?: string }) {
  const t = useTranslations('Chat')
  const [text, setText] = useState(title)
  const keep = () => onDone(text.trim() && text.trim() !== title ? text.trim() : null)
  return (
    <input
      autoFocus
      aria-label={t('name')}
      maxLength={80}
      value={text}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={keep}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          keep()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onDone(null)
        }
      }}
      className={cn('min-w-0 flex-1 rounded-md border border-accent bg-surface px-1.5 focus:ring-3 focus:ring-accent/15 focus:outline-none', className)}
    />
  )
}
